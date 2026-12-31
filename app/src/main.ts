import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import './app/core/install';   // listens for the browser's install offer from the start

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
