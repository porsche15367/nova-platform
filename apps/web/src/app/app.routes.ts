import type { Routes } from '@angular/router';
import { homeRedirect, needsModule, ownScopeOr, roles, signedIn, signedOut } from './core/session';

/** Sales pages need a company that runs brokerage on the platform. */
const sales = needsModule('brokerage');
const MANAGERS = ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'] as const;

export const appRoutes: Routes = [
  { path: 'login', canActivate: [signedOut], loadComponent: () => import('./pages/login') },
  {
    path: '',
    canActivate: [signedIn],
    loadComponent: () => import('./ui/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', canActivate: [homeRedirect], children: [] },
      { path: 'leads', canActivate: [sales, roles('SALESMAN')], loadComponent: () => import('./pages/leads').then((m) => m.MyLeadsPage) },
      { path: 'callbacks', canActivate: [sales, roles('SALESMAN')], loadComponent: () => import('./pages/leads').then((m) => m.CallbacksPage) },
      { path: 'my-deals', canActivate: [sales, roles('SALESMAN')], loadComponent: () => import('./pages/dashboards').then((m) => m.MyDealsPage) },
      { path: 'performance', canActivate: [sales, roles('SALESMAN')], loadComponent: () => import('./pages/dashboards').then((m) => m.PerformancePage) },
      { path: 'payment-plans', canActivate: [sales, roles('CEO', 'GM', 'OPERATIONS', 'ADMIN')], loadComponent: () => import('./pages/deal-plans').then((m) => m.DealPlansPage) },
      { path: 'payment-plans/:id', canActivate: [sales, roles('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER', 'OPERATIONS', 'SALESMAN', 'FINANCE', 'ADMIN')], loadComponent: () => import('./pages/deal-plan').then((m) => m.DealPlanPage) },
      { path: 'to-collect', canActivate: [needsModule('finance'), roles('FINANCE', 'CEO', 'GM')], loadComponent: () => import('./pages/collect/list').then((m) => m.CollectListPage) },
      { path: 'to-collect/:id', canActivate: [needsModule('finance'), roles('FINANCE', 'CEO', 'GM')], loadComponent: () => import('./pages/collect/deal').then((m) => m.CollectDealPage) },
      { path: 'team', canActivate: [sales, roles(...MANAGERS), ownScopeOr('TEAM_LEADER')], loadComponent: () => import('./pages/dashboards').then((m) => m.TeamPage) },
      { path: 'unit', canActivate: [sales, roles('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER'), ownScopeOr('SALES_MANAGER')], loadComponent: () => import('./pages/dashboards').then((m) => m.UnitPage) },
      { path: 'insights', canActivate: [sales, roles('CEO', 'GM', 'DIRECTOR')], loadComponent: () => import('./pages/dashboards').then((m) => m.InsightsPage) },
      { path: 'group', canActivate: [roles('CEO')], loadComponent: () => import('./pages/dashboards').then((m) => m.GroupPage) },
      { path: 'intake', canActivate: [sales, roles('CEO', 'OPERATIONS', 'GM', 'ADMIN')], loadComponent: () => import('./pages/intake').then((m) => m.IntakePage) },
      { path: 'all-leads', canActivate: [sales, roles(...MANAGERS, 'OPERATIONS', 'ADMIN')], loadComponent: () => import('./pages/leads').then((m) => m.AllLeadsPage) },
      { path: 'lead/:id', canActivate: [sales], loadComponent: () => import('./pages/lead').then((m) => m.LeadPage) },
      { path: 'inventory', canActivate: [sales], loadComponent: () => import('./pages/inventory').then((m) => m.InventoryPage) },
      { path: 'deals', canActivate: [sales, roles(...MANAGERS, 'FINANCE')], loadComponent: () => import('./pages/dashboards').then((m) => m.DealsPage) },
      {
        path: 'accounting',
        canActivate: [needsModule('finance'), roles('CEO', 'GM', 'FINANCE')],
        loadComponent: () => import('./pages/finance/finance').then((m) => m.FinancePage),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'entries' },
          { path: 'entries', loadComponent: () => import('./pages/finance/entries').then((m) => m.EntriesPage) },
          { path: 'entries/:id', loadComponent: () => import('./pages/finance/entry').then((m) => m.EntryPage) },
          { path: 'payments', loadComponent: () => import('./pages/finance/payments').then((m) => m.PaymentsPage) },
          { path: 'payments/:id', loadComponent: () => import('./pages/finance/payment').then((m) => m.PaymentPage) },
          { path: 'suppliers', loadComponent: () => import('./pages/finance/suppliers').then((m) => m.SuppliersPage) },
          { path: 'suppliers/:id', loadComponent: () => import('./pages/finance/supplier').then((m) => m.SupplierPage) },
          { path: 'suppliers/invoices/:id', loadComponent: () => import('./pages/finance/invoice').then((m) => m.InvoicePage) },
          { path: 'staff-cash', loadComponent: () => import('./pages/finance/staff-cash').then((m) => m.StaffCashPage) },
          { path: 'staff-cash/:id', loadComponent: () => import('./pages/finance/staff-cash-one').then((m) => m.StaffCashOnePage) },
          { path: 'cheques', loadComponent: () => import('./pages/finance/cheques').then((m) => m.ChequesPage) },
          { path: 'cheques/:id', loadComponent: () => import('./pages/finance/cheque').then((m) => m.ChequePage) },
          { path: 'bank', loadComponent: () => import('./pages/finance/bank').then((m) => m.BankPage) },
          { path: 'bank/:id', loadComponent: () => import('./pages/finance/bank-account').then((m) => m.BankAccountPage) },
          { path: 'summary', loadComponent: () => import('./pages/finance/summary').then((m) => m.SummaryPage) },
          { path: 'tree', loadComponent: () => import('./pages/finance/tree').then((m) => m.TreePage) },
          { path: 'tree/:id', loadComponent: () => import('./pages/finance/statement').then((m) => m.StatementPage) },
          { path: 'balance', loadComponent: () => import('./pages/finance/balance').then((m) => m.BalancePage) },
          { path: 'months', loadComponent: () => import('./pages/finance/months').then((m) => m.MonthsPage) },
          { path: 'history', loadComponent: () => import('./pages/finance/history').then((m) => m.HistoryPage) },
        ],
      },
      { path: 'profile', loadComponent: () => import('./pages/profile').then((m) => m.ProfilePage) },
      { path: 'profile/password', loadComponent: () => import('./pages/profile').then((m) => m.PasswordPage) },
      { path: 'people/:id', loadComponent: () => import('./pages/profile').then((m) => m.ProfilePage) },
      { path: 'notifications', loadComponent: () => import('./pages/alerts').then((m) => m.AlertsPage) },
      { path: 'alerts', redirectTo: 'notifications' },
      { path: 'rules', canActivate: [sales, roles('CEO', 'GM')], loadComponent: () => import('./pages/rules').then((m) => m.RulesPage) },
      {
        path: 'admin',
        canActivate: [roles('CEO', 'GM', 'ADMIN')],
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'people' },
          { path: 'people', loadComponent: () => import('./pages/admin/people').then((m) => m.PeoplePage) },
          { path: 'org', loadComponent: () => import('./pages/admin/org').then((m) => m.OrgPage) },
          { path: 'companies', canActivate: [roles('CEO')], loadComponent: () => import('./pages/admin/companies').then((m) => m.CompaniesPage) },
        ],
      },
      { path: '**', redirectTo: '' },
    ],
  },
];
