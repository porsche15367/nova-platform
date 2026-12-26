-- Employee files: HR runs in the brokerage company, everyone already working there gets a file, and a file keeps up with its login.

UPDATE companies SET modules = array_append(modules, 'hr') WHERE slug = 'nova-marketing' AND NOT ('hr' = ANY (modules));
--> statement-breakpoint

-- One file for each person ever placed in a company with HR. What nobody has typed yet stays empty, for HR to fill in.
INSERT INTO employees (company_id, number, user_id, name, phone)
SELECT p.company_id, row_number() OVER (PARTITION BY p.company_id ORDER BY u.created_at, u.id), u.id, u.name, u.phone
  FROM (SELECT DISTINCT m.company_id, m.user_id FROM memberships m JOIN companies c ON c.id = m.company_id WHERE 'hr' = ANY (c.modules)) p
  JOIN users u ON u.id = p.user_id
 WHERE u.group_role IS DISTINCT FROM 'CEO';
--> statement-breakpoint
INSERT INTO employee_events (company_id, employee_id, type) SELECT company_id, id, 'FILE_ADDED' FROM employees;
--> statement-breakpoint

-- One name and one phone for a person, whichever page they are changed on.
CREATE FUNCTION employee_follows_login() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE employees SET name = NEW.name, phone = NEW.phone WHERE user_id = NEW.id;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_to_employees AFTER UPDATE OF name, phone ON users FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.phone IS DISTINCT FROM NEW.phone) EXECUTE FUNCTION employee_follows_login();
--> statement-breakpoint

CREATE FUNCTION employee_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'employee_events is append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER employee_events_fixed BEFORE UPDATE OR DELETE ON employee_events FOR EACH ROW EXECUTE FUNCTION employee_events_append_only();
--> statement-breakpoint
CREATE TRIGGER employee_events_no_truncate BEFORE TRUNCATE ON employee_events FOR EACH STATEMENT EXECUTE FUNCTION employee_events_append_only();
--> statement-breakpoint

-- A salary is decided once and its amounts never change: a raise is a new line.
CREATE FUNCTION employee_salaries_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'PENDING' OR NEW.salary <> OLD.salary OR NEW.allowances <> OLD.allowances
     OR NEW.starts_on <> OLD.starts_on OR NEW.employee_id <> OLD.employee_id OR NEW.asked_by <> OLD.asked_by THEN
    RAISE EXCEPTION 'HR_SALARY_FIXED';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER employee_salaries_fixed BEFORE UPDATE OR DELETE ON employee_salaries FOR EACH ROW EXECUTE FUNCTION employee_salaries_fixed();
