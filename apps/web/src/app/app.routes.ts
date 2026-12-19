import type { Routes } from '@angular/router';
import { homeRedirect, roles, signedIn, signedOut } from './core/session';

const MANAGERS = ['CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER'] as const;

export const appRoutes: Routes = [
  { path: 'login', canActivate: [signedOut], loadComponent: () => import('./pages/login') },
  {
    path: '',
    canActivate: [signedIn],
    loadComponent: () => import('./ui/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', canActivate: [homeRedirect], children: [] },
      { path: 'leads', canActivate: [roles('SALESMAN')], loadComponent: () => import('./pages/leads').then((m) => m.MyLeadsPage) },
      { path: 'callbacks', canActivate: [roles('SALESMAN')], loadComponent: () => import('./pages/leads').then((m) => m.CallbacksPage) },
      { path: 'my-deals', canActivate: [roles('SALESMAN')], loadComponent: () => import('./pages/dashboards').then((m) => m.MyDealsPage) },
      { path: 'performance', canActivate: [roles('SALESMAN')], loadComponent: () => import('./pages/dashboards').then((m) => m.PerformancePage) },
      { path: 'team', canActivate: [roles(...MANAGERS)], loadComponent: () => import('./pages/dashboards').then((m) => m.TeamPage) },
      { path: 'unit', canActivate: [roles('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER')], loadComponent: () => import('./pages/dashboards').then((m) => m.UnitPage) },
      { path: 'insights', canActivate: [roles('CEO', 'GM', 'DIRECTOR')], loadComponent: () => import('./pages/dashboards').then((m) => m.InsightsPage) },
      { path: 'group', canActivate: [roles('CEO')], loadComponent: () => import('./pages/dashboards').then((m) => m.GroupPage) },
      { path: 'intake', canActivate: [roles('OPERATIONS', 'GM', 'ADMIN')], loadComponent: () => import('./pages/intake').then((m) => m.IntakePage) },
      { path: 'all-leads', canActivate: [roles(...MANAGERS, 'OPERATIONS', 'ADMIN')], loadComponent: () => import('./pages/leads').then((m) => m.AllLeadsPage) },
      { path: 'lead/:id', loadComponent: () => import('./pages/lead').then((m) => m.LeadPage) },
      { path: 'deals', canActivate: [roles(...MANAGERS, 'FINANCE')], loadComponent: () => import('./pages/dashboards').then((m) => m.DealsPage) },
      { path: 'alerts', loadComponent: () => import('./pages/alerts').then((m) => m.AlertsPage) },
      { path: 'rules', canActivate: [roles('CEO', 'GM')], loadComponent: () => import('./pages/rules').then((m) => m.RulesPage) },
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
