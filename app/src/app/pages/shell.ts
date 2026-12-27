import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <router-outlet />
    <nav class="tabs">
      <a routerLink="/home" routerLinkActive="active"><span class="ic">⌂</span>Home</a>
      <a routerLink="/txns" routerLinkActive="active"><span class="ic">☰</span>Entries</a>
      <a routerLink="/import" routerLinkActive="active" class="fab"><span class="ic">⇪</span>Upload</a>
      <a routerLink="/reports" routerLinkActive="active"><span class="ic">▤</span>Reports</a>
      <a routerLink="/more" routerLinkActive="active"><span class="ic">≡</span>More</a>
    </nav>
  `,
})
export class Shell {}
