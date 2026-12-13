# Streamcraft

Streamcraft is a focused creator workspace for developing a video or livestream idea into editable publishing copy and thumbnail directions.

## Stack

- **Frontend:** React 19, TypeScript, and Vite. Vite keeps the creator workspace quick to iterate on and serves the API through a local development proxy.
- **Backend:** Rust with Axum. Project validation, provider boundaries, and persistence stay on the server.
- **Database:** SQLite through `rusqlite`; project records persist across refreshes and restarts. Generated images are not stored in database rows.
- **Providers:** Rust traits separate text suggestions and image generation from the workflow. The current text provider is a clearly labeled local development provider. No image provider adapter or credentials are connected yet.

## Run locally

Use two terminals from the repository root.

```sh
cd backend
cargo run
```

```sh
cd frontend
npm install
npm run dev
```

Open the Vite URL printed in the frontend terminal, usually `http://localhost:5173`. The Rust API listens on `http://127.0.0.1:8787`.

To serve the built frontend through the Rust server, run `npm run build` in `frontend`, then run `cargo run` from `backend`. The backend serves `../frontend/dist` after its API routes.

## Configuration

See [.env.example](.env.example) for server configuration names. The API reads its environment when it starts:

- `STREAMCRAFT_API_PORT` — API port; defaults to `8787`.
- `STREAMCRAFT_DATABASE_PATH` — SQLite file path relative to the server's working directory; defaults to `data/streamcraft.sqlite3`.
- `STREAMCRAFT_ASSET_DIRECTORY` — local thumbnail file directory; defaults to `data/assets`. SQLite keeps only a reference to each image.
- `STREAMCRAFT_BOOK_DIRECTORY` — local directory for uploaded PDF/EPUB sources; defaults to `data/books`.
- `STREAMCRAFT_REQUIRE_AUTH`, `STREAMCRAFT_AUTH_USERNAME`, and `STREAMCRAFT_AUTH_PASSWORD` — optional HTTP Basic Auth for a private single-user deployment. When auth is required, the server refuses to start until a username and a password of at least 16 characters are configured.
- `STREAMCRAFT_IMAGE_PROVIDER_URL` and `STREAMCRAFT_IMAGE_PROVIDER_KEY` — reserved for the image provider adapter. Adding values alone does not enable image generation; a provider adapter still needs to be implemented and connected. Keep credentials in the Rust server environment, never in browser code.

No external credentials are required for the current local workflow. The app does not claim that local text suggestions or CSS direction sketches are AI-generated images.

## Deploy to Render

The repository includes a Dockerfile and a Render Blueprint in [render.yaml](render.yaml). Connect the GitHub repository to Render and create a Blueprint from that file. During setup, provide a username and a unique password of at least 16 characters; HTTP Basic Auth keeps the app behind that prompt.

The Blueprint attaches a 1 GB persistent disk for SQLite, uploaded books, and generated image files. Render's free web services do not support persistent disks, so this configuration uses the paid `0.5c-512mb` service plan. Current listed pricing is $7/month for that compute plan plus $0.25/month for a 1 GB disk, before bandwidth or plan changes. Check the [Render pricing page](https://render.com/pricing) before creating the service. After the Blueprint is connected, Render waits for GitHub Actions checks to pass before deploying pushes to `main`.

The deployed app uses one shared password; it does not provide individual accounts or isolate data between viewers. Keep the URL and credentials private. The health check endpoint is public and returns only service status.

## Current workflow

- Create, reopen, rename, duplicate, and delete projects.
- Edit a brief with only a topic required; edits autosave to SQLite.
- Generate editable, local development suggestions for titles, descriptions, comments, agendas, and tags. Regenerate supported sections individually and copy fields.
- Create three different local thumbnail directions at a time, review their visual rationale, edit a refinement instruction, and preserve the directions with the project.
- Download a JSON project bundle with its brief, copy, concepts, and prompts.
- View provider and storage setup status in Settings. Thumbnail files use a separate local filesystem storage interface.
- Upload a PDF or EPUB to create a book series. Streamcraft extracts the title and author where available, detects chapter headings, and adds an introduction/preface episode to an editable plan. You can add missed chapters, select episodes, and create an individual livestream project for each selected episode.
- Each book episode opens in the normal project workflow with editable, rule-based title and description starters, a chapter agenda, and three local thumbnail direction starters. These are development suggestions, not AI-generated copy or images.

No image generation or real AI text provider is connected yet, so PNG/JPEG export becomes available after an image provider returns a real thumbnail. Book uploads are limited to 30 MB and EPUB processing rejects archives above 100 MB expanded size. Scanned PDFs need OCR before chapter detection can work. Uploaded book sources are stored locally; remote object storage and book-reference processing for standalone projects are not connected.
