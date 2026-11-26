# Satya Portfolio (Node + SQLite + Admin)

## Run
1. Install Node 18+.
2. `npm install`
3. Set env vars (see `.env.example`), then:
   - Mac/Linux: `ADMIN_PASSWORD=yourpass SESSION_SECRET=longrandom npm start`
   - Windows PowerShell: `$env:ADMIN_PASSWORD="yourpass"; $env:SESSION_SECRET="longrandom"; npm start`
4. Site: http://localhost:3000  ·  Admin: http://localhost:3000/admin

Edit your name, bio, skills, links, and projects in /admin. Messages from the contact form show up there too.
Data lives in `portfolio.db` (back it up). Deploy to Render, Railway, or any VPS; set the two env vars there.
