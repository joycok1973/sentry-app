import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { Store } from './core/store.service';

const authed: CanActivateFn = () => {
  const s = inject(Store), r = inject(Router);
  if (s.ready()) return true;
  return r.parseUrl(s.needsInit() && s.user() ? '/setup' : '/login');
};

// the server refuses these calls from anyone else too
const adminOnly: CanActivateFn = () => inject(Store).perm() === 'admin' || inject(Router).parseUrl('/more');

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./pages/login').then(m => m.Login) },
  { path: 'register', loadComponent: () => import('./pages/register').then(m => m.Register) },
  { path: 'my', loadComponent: () => import('./pages/my-statement').then(m => m.MyStatement) },
  { path: 'admin', loadComponent: () => import('./pages/admin').then(m => m.Admin) },
  { path: 'setup', loadComponent: () => import('./pages/setup').then(m => m.Setup) },
  {
    path: '', canActivate: [authed], loadComponent: () => import('./pages/shell').then(m => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'home' },
      { path: 'home', loadComponent: () => import('./pages/home').then(m => m.Home) },
      { path: 'txns', loadComponent: () => import('./pages/txns').then(m => m.Txns) },
      { path: 'import', loadComponent: () => import('./pages/import').then(m => m.ImportPage) },
      { path: 'reports', loadComponent: () => import('./pages/reports').then(m => m.Reports) },
      { path: 'users', canActivate: [adminOnly], loadComponent: () => import('./pages/users').then(m => m.Users) },
      { path: 'backup', canActivate: [adminOnly], loadComponent: () => import('./pages/backup').then(m => m.BackupPage) },
      { path: 'years', canActivate: [adminOnly], loadComponent: () => import('./pages/years').then(m => m.YearsPage) },
      { path: 'access', canActivate: [adminOnly], loadComponent: () => import('./pages/access').then(m => m.Access) },
      { path: 'more', loadComponent: () => import('./pages/more').then(m => m.More) },
      { path: 'entry', loadComponent: () => import('./pages/entry').then(m => m.Entry) },
      { path: 'flats', redirectTo: 'vendors' },
      { path: 'association', loadComponent: () => import('./pages/association').then(m => m.Association) },
      { path: 'history', loadComponent: () => import('./pages/history').then(m => m.History) },
      { path: 'old-dues', redirectTo: 'opening' },
      { path: 'vendors', loadComponent: () => import('./pages/vendors').then(m => m.Vendors) },
      { path: 'vendor-statements', data: { statements: true }, loadComponent: () => import('./pages/vendors').then(m => m.Vendors) },
      { path: 'saved-dues', loadComponent: () => import('./pages/saved-dues').then(m => m.SavedDues) },
      { path: 'invoices', loadComponent: () => import('./pages/invoices').then(m => m.Invoices) },
      { path: 'statement', redirectTo: 'reports' },
      { path: 'reconcile', loadComponent: () => import('./pages/reconcile').then(m => m.Reconcile) },
      { path: 'outstanding', loadComponent: () => import('./pages/outstanding').then(m => m.Outstanding) },
      { path: 'flats/:no', loadComponent: () => import('./pages/flat-detail').then(m => m.FlatDetail) },
      { path: 'ledgers', loadComponent: () => import('./pages/ledgers').then(m => m.Ledgers) },
      { path: 'opening', loadComponent: () => import('./pages/opening').then(m => m.Opening) },
      { path: 'fds', loadComponent: () => import('./pages/fds').then(m => m.Fds) },
    ],
  },
  { path: '**', redirectTo: '' },
];
