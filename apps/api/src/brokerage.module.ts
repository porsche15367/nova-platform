import { Module } from '@nestjs/common';
import { LeadsController } from './leads/leads.controller';
import { LeadsService } from './leads/leads.service';
import { LeadActionsService } from './leads/lead-actions.service';
import { LeadQueriesService } from './leads/lead-queries.service';
import { AccessService } from './leads/access.service';
import { AssignmentService } from './leads/assignment.service';
import { EscalationService } from './leads/escalation.service';
import { HandoverService } from './leads/handover.service';
import { CampaignsController } from './campaigns/campaigns.controller';
import { CampaignsService } from './campaigns/campaigns.service';
import { DealsController } from './deals/deals.controller';
import { DealPlansController, ProjectPlansController } from './deals/plans.controller';
import { PlansService } from './deals/plans.service';
import { ReservationsService } from './deals/reservations.service';
import { ReferralsService } from './leads/referrals.service';
import { DealsService } from './deals/deals.service';
import { AttachmentsController } from './attachments/attachments.controller';
import { StorageService } from './attachments/storage.service';
import { PerformanceController } from './performance/performance.controller';
import { PerformanceService } from './performance/performance.service';
import { InventoryController } from './inventory/inventory.controller';
import { InventoryService } from './inventory/inventory.service';
import { UnitImportService } from './inventory/unit-import.service';

const providers = [
  LeadsService,
  LeadActionsService,
  LeadQueriesService,
  AccessService,
  AssignmentService,
  EscalationService,
  HandoverService,
  CampaignsService,
  DealsService,
  ReservationsService,
  ReferralsService,
  PlansService,
  StorageService,
  PerformanceService,
  InventoryService,
  UnitImportService,
];

/**
 * The brokerage (sales) module. It depends only on the core (companies, org, users, settings,
 * notifications, clock), never on HR or Finance, so it can be sold on its own.
 */
@Module({
  controllers: [LeadsController, CampaignsController, DealPlansController, ProjectPlansController, DealsController, AttachmentsController, PerformanceController, InventoryController],
  providers,
  exports: providers,
})
export class BrokerageModule {}

/** The same services without HTTP controllers, for the worker process. */
@Module({ providers, exports: providers })
export class BrokerageCoreModule {}
