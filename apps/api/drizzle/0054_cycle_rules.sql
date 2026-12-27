-- A cancelled deal pays nobody: nothing of its commission can be paid or approved until it is brought back. The rest is as before.
CREATE OR REPLACE FUNCTION team_share_released(entry uuid, person uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN x.cancelled THEN 0 WHEN x.cleared >= x.total THEN x.amount ELSE floor(x.amount::numeric * x.cleared / x.total)::bigint END
    FROM (SELECT s.amount, c.amount + c.vat AS total, commission_cleared(c.id) AS cleared, d.finance_status = 'CANCELLED' AS cancelled
            FROM commission_shares s JOIN commission_parts c ON c.id = s.part_id JOIN deals d ON d.id = c.deal_id WHERE s.entry_id = entry AND s.user_id = person) x
$$;
--> statement-breakpoint

-- As before, and who takes staff cash is part of what was approved.
CREATE OR REPLACE FUNCTION finance_payment_payroll() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.payroll_run_id, NEW.pay_method, NEW.advance_id) IS DISTINCT FROM (OLD.payroll_run_id, OLD.pay_method, OLD.advance_id) OR (OLD.payroll_run_id IS NOT NULL AND NEW.version <> OLD.version) THEN
    RAISE EXCEPTION 'FIN_PAYROLL_STATE';
  END IF;
  IF NEW.version = OLD.version AND NEW.staff_employee_id IS DISTINCT FROM OLD.staff_employee_id THEN RAISE EXCEPTION 'FIN_PAYMENT_STATE'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint

-- Clients of a salesman who changed team before this: they go with the salesman, when it is clear which team that is.
UPDATE leads l SET team_id = x.team, sales_unit_id = x.unit
  FROM (SELECT m.company_id, m.user_id, min(m.org_unit_id::text)::uuid AS team, min(o.parent_id::text)::uuid AS unit FROM memberships m JOIN org_units o ON o.id = m.org_unit_id
         WHERE m.role = 'SALESMAN' AND m.is_active GROUP BY m.company_id, m.user_id HAVING count(*) = 1) x
 WHERE l.company_id = x.company_id AND l.holder_user_id = x.user_id AND l.stage = 'SALESMAN' AND l.team_id IS DISTINCT FROM x.team;
--> statement-breakpoint

-- And every lead names the team leader and sales manager who have the seat now.
UPDATE leads l SET team_leader_id = x.leader, sales_manager_id = x.manager
  FROM (SELECT y.id,
               (SELECT m.user_id FROM memberships m JOIN users u ON u.id = m.user_id AND u.is_active WHERE m.org_unit_id = y.team_id AND m.role = 'TEAM_LEADER' AND m.is_active LIMIT 1) AS leader,
               (SELECT m.user_id FROM memberships m JOIN users u ON u.id = m.user_id AND u.is_active WHERE m.org_unit_id = y.sales_unit_id AND m.role = 'SALES_MANAGER' AND m.is_active LIMIT 1) AS manager
          FROM leads y WHERE y.stage <> 'OPERATIONS') x
 WHERE x.id = l.id AND (l.team_leader_id, l.sales_manager_id) IS DISTINCT FROM (x.leader, x.manager);
--> statement-breakpoint

-- A client whose only sale was cancelled before this is open again.
UPDATE leads l SET status = CASE WHEN EXISTS (SELECT 1 FROM deals d WHERE d.lead_id = l.id AND d.finance_status <> 'CANCELLED') THEN 'RESERVATION'::lead_status ELSE 'INTERESTED'::lead_status END
 WHERE l.status = 'DONE_DEAL' AND EXISTS (SELECT 1 FROM deals d WHERE d.lead_id = l.id AND d.finance_status = 'CANCELLED')
   AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.lead_id = l.id AND d.kind = 'DONE_DEAL' AND d.finance_status <> 'CANCELLED');
