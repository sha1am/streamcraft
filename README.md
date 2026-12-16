# Streamcraft

Streamcraft is a focused creator workspace for developing a video or livestream idea into editable publishing copy and thumbnail directions.

## Stack

- **Frontend:** React 19, TypeScript, and Vite. Vite keeps the creator workspace quick to iterate on and serves the API through a local development proxy.
- **Backend:** Rust with Axum. Project validation, provider boundaries, and persistence stay on the server.
- **Database:** SQLite through `rusqlite` for local development, or Supabase Postgres for hosted deployments. Generated images stay in object storage, outside project rows.
- **File storage:** local folders for development, or a private Supabase Storage bucket for hosted book uploads and thumbnail files.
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
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — server-only credentials that switch project and file persistence to Supabase. Never expose the service role key in frontend code or commit it.
- `SUPABASE_STORAGE_BUCKET` — private object bucket name; defaults to `streamcraft-assets`.
- `STREAMCRAFT_REQUIRE_SUPABASE` — set to `true` for a hosted app that must refuse startup without Supabase credentials. This prevents accidental writes to an ephemeral local database.
- `STREAMCRAFT_REQUIRE_AUTH`, `STREAMCRAFT_AUTH_USERNAME`, and `STREAMCRAFT_AUTH_PASSWORD` — HTTP Basic Auth for a private single-user deployment. Supabase requires a login. Local development without a login binds to loopback. When auth is required, the server refuses to start until a username and a password of at least 16 characters are configured.
- `STREAMCRAFT_IMAGE_PROVIDER_URL` and `STREAMCRAFT_IMAGE_PROVIDER_KEY` — reserved for the image provider adapter. Adding values alone does not enable image generation; a provider adapter still needs to be implemented and connected. Keep credentials in the Rust server environment, never in browser code.

No external credentials are required for the current local workflow. The app does not claim that local text suggestions or CSS direction sketches are AI-generated images.

## Deploy to Render

The repository includes a Dockerfile and a free Render Blueprint in [render.yaml](render.yaml). Hosted persistence uses a free Supabase project because Render Free has no persistent disk and its local filesystem is reset when the service restarts or redeploys.

1. Create a free Supabase project.
2. Open its SQL Editor and run [supabase/schema.sql](supabase/schema.sql). This creates the project table and a private `streamcraft-assets` bucket.
3. Connect this GitHub repository to Render and create a Blueprint from `render.yaml`.
4. When Render prompts for environment values, enter the Supabase project URL and **service_role** key directly in the Render dashboard. Also choose a username and a unique password of at least 16 characters. Keep these values out of chat, source files, and commits.
5. Once the Blueprint is active, Render deploys pushes to `main` after GitHub Actions checks pass.

The app uses one shared password and does not provide individual accounts. Render Free services sleep after inactivity and can take time to wake. Supabase Free currently includes limited database, object storage, and transfer quotas; inactive projects can pause and need to be restored. Review the current [Render Free plan](https://render.com/docs/free), [Supabase pricing and quotas](https://supabase.com/pricing), and [Supabase pause behavior](https://supabase.com/docs/guides/platform/free-project-pausing) before relying on the service. There is no paid Render disk in this configuration; all persistent project data and uploaded files are in Supabase.

The deployed app uses one shared password; it does not provide individual accounts or isolate data between viewers. Keep the URL and credentials private. The health check endpoint is public and returns only service status.

## Current workflow

- Each top-level project is a playlist. Overview, Projects and the sidebar show each playlist once. Search by playlist or episode title, then open the playlist to browse its episodes.
- **Book reading** uses the chapter plan for episode order. **Custom playlist** lets you add livestream, video or other episodes in creation order.
- Open an episode to edit it, jump to its thumbnail or export, or move to another episode on the same editing tab. Use the playlist name to return to the list.
- Existing books use the saved episode links, so no re-import is required. The API retains individual episode records for editing. Deleting a playlist also removes its episodes. Duplicating a playlist creates a new plan without copying episode edits.
- Edit a brief with only a topic required. Changes autosave to the workspace database.
- Generate editable, local development suggestions for titles, descriptions, comments, agendas, and tags. Regenerate supported sections individually and copy fields.
- Create three different local thumbnail directions at a time, review their visual rationale, edit a refinement instruction, and preserve the directions with the project.
- Download a JSON project bundle with its brief, copy, concepts, and prompts.
- View provider and storage setup status in Settings. Hosted thumbnail and book files use a private Supabase Storage bucket through the Rust server.
- In **Settings → Account cutouts**, add up to 24 photos or choose **Use playlist cutouts** to copy an existing library. Checked faces rotate across playlists. Clearing the selection disables automatic portraits. A pinned face overrides this for its episode.
- Choose **New project → Book or notes**, upload a searchable PDF or EPUB (30 MB) or UTF-8 TXT or Markdown (200 KB), and optionally supply a playlist title and a planning instruction. **Create video drafts** saves a single playlist with linked livestreams. Books default to a preface and one video per detected chapter. Notes use headings and omit the preface by default. The planner uses local rules for phrases like “skip the intro”, “two chapters per video”, “make five videos” (including any introduction), “short descriptions”, “examples” and “exercises”. It supports up to 80 videos and cannot create more sections than it detects.
- Open a draft, edit the topic and description, and check the thumbnail. **Accept & finalize** freezes that episode’s copy and stores the rendered 1280 × 720 PNG privately. Reopening a finalized video shows the saved copy, thumbnail, file path and download. **Reopen for editing** removes its server snapshot and leaves local files intact.
- To save PNGs directly, connect the **streamcraft** subfolder of **iCloud+Hub/storeroom** under **Settings → Final thumbnail folder** in Chrome or Edge. The browser stores folder access separately on each device. With permission, approval writes the PNG to that folder. Otherwise use **Save to folder** or **Download PNG**. The displayed target assumes you chose the intended iCloud Drive location.

Pick **Thumbnail theme** when creating a book, notes or custom livestream playlist. Auto follows the creative instructions or playlist prompt and defaults to teal. A named theme sets the background and accent for the playlist. Change it in the playlist overview, or override a single video in Thumbnail studio. Choose **Playlist** there to resume inheritance. A custom background image takes priority over the background color. Finalized PNGs stay frozen.

Generated titles and descriptions use normalized spacing. The review screen flags incomplete chapter labels, repeated words, unreadable characters and unusually spaced letters. These are rule-based checks. Manually edited descriptions keep their formatting.

**Refresh video** in a playlist row or episode previews the latest deployed title, description and thumbnail for that episode. **Keep current** discards the preview. Applying restores automatic descriptions. Replacing a final removes its saved PNG from Streamcraft and returns the video to review. Local files stay in place.

For PDF and EPUB playlists, Streamcraft checks [Open Library](https://openlibrary.org/dev/docs/api/covers) for a cover using the ISBN or, when unavailable, the book title and author. The lookup excludes the book file, notes, prompt and portraits. Matches are cached. If the lookup fails, Streamcraft uses the first PDF page or embedded EPUB cover. In Thumbnail studio, **From book** selects that source for one episode. A custom cover upload takes priority across the playlist. Install Poppler locally for PDF covers. The Docker image includes it. Transparent PNGs layer over the background. Standard photos use a framed crop. Click a face to pin it to one stream and choose Auto to resume rotation. Book covers, pins, framing, colors and layouts sync with your account. Previous playlist libraries stay available until you set up account cutouts. Wait for “Synced with your account” before closing the page.

To migrate an earlier browser library, open Thumbnail studio for the book in the original browser and choose **Import to my account**. This option appears when the account library is empty. Original browser data remains as a backup. The standalone offline editor is independent.

Each deployment has one login. Anyone using those credentials shares the workspace. Changing the password preserves artwork. Changing the configured username selects a different artwork namespace. Projects and books remain deployment-wide. Rust serves originals from a private storage prefix and stores library metadata and small picker previews in service-only rows prefixed with `art-` in the Supabase projects table. These rows are excluded from project lists and exports. No extra SQL migration is needed. Local development uses SQLite and the configured asset directory.

## Livestream publishing

Streamcraft builds titles from the playlist name, the sequential video number and the topic. For example, **C Programming: A Modern Approach | 01 – Preface & Introduction**. Chapter 1 is video 02 when the preface comes first. An overlong title stays intact. Shorten the inputs before approval. See [YouTube video details](https://support.google.com/youtube/answer/57404?hl=en) and [thumbnail guidelines](https://support.google.com/youtube/answer/72431?hl=en).

The Rust publishing module produces the first-person description and hashtag block. Add session context in Review to update the default. Editing the description manually keeps it until you regenerate. The editor layers a supplied or built-in background, the unmodified book cover and a selected photo, then draws the badge, separators and measured text on Canvas. Streamcraft renders at 2560 × 1440 and downsamples to 1280 × 720. Download PNG or JPEG. Text-only mode keeps the same typography and badge.

### Optional generation adapters

Default text and thumbnail generation require no API subscription. To enable opt-in external requests, configure trusted adapter endpoints on the Rust server. A user click on **Draft with AI** or **Generate AI background** sends a POST with JSON fields `prompt` and `inputs`. Prompts live in `backend/src/studio.rs`. No calls run during layout edits. Only the supplied playlist name, number, topic and task-specific input fields are sent. Original portraits, book files and covers stay out of provider requests.

- `STREAMCRAFT_DESCRIPTION_URL` accepts the session metadata plus author and context. Return JSON with a single `description` string, up to 1,200 characters, without hashtags. Streamcraft adds the hashtags.
- `STREAMCRAFT_BACKGROUND_URL` accepts the session metadata plus creative instructions. Return raw PNG or JPEG bytes under 12 MB. The saved background stays independent of the final PNG and editable layers.
- Optional `_KEY` and `_PROMPT` variables replace the corresponding `_URL` suffix to configure a bearer token and a custom prompt. The endpoints are adapter contracts. A vendor requiring a different payload needs a translation layer.


Book uploads are limited to 30 MB and EPUB processing rejects archives above 100 MB expanded size. Scanned PDFs need OCR before chapter detection can work. Uploaded book sources are stored in the configured file storage provider; book-reference processing for standalone projects is not connected.
