# Apartment Accounts (PWA)

Mobile-first accounting app for apartment associations. Angular + PWA, no backend: the app is a static site
(GitHub Pages) and the books are JSON files in a **private GitHub repo**, one file per financial year.
See [PRD.md](PRD.md) for the full product requirements.

## One-time setup for an association
1. Create a free GitHub **organization** and a **private** repo for the data (e.g. `AKOTT-org/AKOTT`). Leave it empty.
2. Add each person as a collaborator (Write = editor, Read = viewer).
3. Each person creates a **fine-grained personal access token**: GitHub, Settings, Developer settings, Fine-grained tokens.
   Repository access = only the data repo. Permission **Contents: Read and write** (read-only users: Read).
4. Edit `app/public/app-config.txt` (no secrets in it): set `repo=owner/name`, title, FY start month, default maintenance.
5. Deploy: push this project to GitHub, enable Pages (source: GitHub Actions). `.github/workflows/deploy.yml` builds `app/`.
6. Open the app, sign in with GitHub username + token (and an optional PIN so the token is kept encrypted on the device).
   The first editor to sign in sets up the books; then enter flats, opening balances and upload the statement.

## Develop
```bash
cd app
npm install
npm start          # http://localhost:4200
npm run build
npx esbuild scripts/test-engine.mts --bundle --platform=node --format=esm --outfile=scripts/.engine.mjs --external:../node_modules/pdfjs-dist/legacy/build/pdf.mjs && node scripts/.engine.mjs   # logic checks against docs/2026-04-APR.pdf
```
