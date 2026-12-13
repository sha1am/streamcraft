# YouTube Creator Workflow Studio --- Codex Build Specification

## 1. Product goal

Build a polished web application that helps me prepare YouTube
livestreams and videos faster, with thumbnail creation as a first-class
feature.

The app should reduce repetitive creator work: start with a stream/video
idea, develop its packaging, generate and refine thumbnail concepts, and
export the finished assets and copy.

This is a creator-workflow tool, **not** a public-facing channel website
and not a generic image gallery.

## 2. Creative direction

The visual quality should feel premium, deliberate, modern, and
authentic.

Creative references: - **MKBHD:** restrained, precise, premium visual
presentation. - **MrBeast:** bold visual hierarchy, strong curiosity,
instantly understandable concepts. - **Mrwhosetheboss:** polished
technology-creator aesthetic and thoughtful composition.

These are quality and art-direction references, not templates to copy.
Do not reproduce their logos, distinctive branding, or specific
thumbnails.

### Thumbnail constraints

-   Do not make a face, portrait, or cut-out creator image the default
    focal point.
-   For the initial version, prioritize concepts that work without
    showing my face.
-   Use strong objects, devices, environments, visual metaphors,
    typography, lighting, contrast, and composition.
-   Avoid generic AI-looking compositions, clutter, excessive glow,
    random decorative elements, and unreadable text.
-   The thumbnail does not need to resemble my channel's older
    thumbnails. Be creatively independent while keeping a consistent
    level of quality.
-   Make the design feel like a real, professionally art-directed
    YouTube thumbnail.

## 3. Primary user journey

The main workflow should be simple and guided:

1.  **Create a project** for a livestream or video.
2.  **Describe the content** --- topic, key idea, intended audience,
    important details, and optional references.
3.  **Develop packaging** --- generate title ideas, a concise
    description, and optional supporting copy.
4.  **Generate thumbnail directions** --- produce several genuinely
    different visual concepts, not minor variations of one layout.
5.  **Choose a direction** and refine it through follow-up instructions.
6.  **Export** the final thumbnail and copy in formats that are easy to
    use in YouTube Studio.

The user should be able to skip optional steps and work directly on a
thumbnail when desired.

## 4. Core features

### 4.1 Project dashboard

Create a dashboard that: - Lists recent projects. - Shows project title,
content type, last updated time, and thumbnail status. - Supports
creating, opening, renaming, duplicating, and deleting projects. - Has a
clear primary action: **New project**. - Includes useful empty states
and loading states.

Content types: - Livestream - Video - Other

### 4.2 Project brief

Provide a focused brief form with: - Working title / topic (required). -
Content type. - Short description or summary. - Main talking points /
agenda. - Intended audience (optional). - Desired tone (optional). -
Important words or phrases (optional). - Reference links or uploaded
reference images (optional).

Do not force users to fill every field. The app should work with only a
topic and a short description.

### 4.3 AI-assisted content packaging

Generate useful suggestions based on the project brief: - YouTube title
ideas. - A recommended title with a short explanation. - Video/stream
description. - Optional pinned comment. - Optional chapter outline or
livestream agenda. - Optional tags / keywords.

Requirements: - Suggestions must be editable. - Allow regenerating an
individual section without regenerating everything. - Allow copying
individual fields. - Avoid keyword stuffing, misleading clickbait, and
repetitive generic wording. - Keep the creator's voice natural and
credible.

### 4.4 Thumbnail studio --- the central feature

The thumbnail studio is the most important part of the product.

#### Inputs

Use the project brief as context, with additional controls for: -
Thumbnail concept / central visual. - Text to appear on the thumbnail
(optional). - Mood and visual style. - Objects or elements that must
appear. - Elements to avoid. - Reference image uploads. - Aspect ratio,
defaulting to YouTube's 16:9 thumbnail format.

#### Concept generation

Before image generation, create multiple distinct thumbnail directions.
Each direction should explain: - Core visual idea. - Main
subject/object. - Composition and focal point. - Background and
environment. - Lighting and color direction. - Suggested on-image text,
if any. - Why the concept communicates the video's promise.

The concepts should be visually and compositionally different from one
another.

#### Image generation

-   Generate a high-quality thumbnail from the selected direction.
-   Use an image-generation provider through a replaceable provider
    interface.
-   Keep provider credentials on the server; never expose secret API
    keys in browser code.
-   Show generation progress, errors, and retry actions.
-   Preserve the prompt and settings used for each generated version.
-   Do not silently replace an existing selected thumbnail.

If image generation is not configured, show a clear setup state
explaining which server-side environment variable is missing. Do not
pretend an image was generated.

#### Iteration and refinement

Allow natural-language refinement, such as: - Make the main object
larger. - Simplify the background. - Improve contrast. - Use a more
premium lighting style. - Make the text more readable. - Create a
completely different composition. - Remove an unwanted element.

Each refinement should create a new version and preserve previous
versions.

#### Thumbnail review

Provide: - A large preview. - A grid of generated concepts and
versions. - Select / mark as final. - Compare versions. - Regenerate. -
Refine with a text instruction. - Download/export. - Delete a version
with confirmation.

Include a small-size preview so the creator can judge whether the
thumbnail remains readable at typical YouTube display sizes.

#### Thumbnail quality checks

Where practical, provide automated or rule-based checks for: - 16:9
composition. - Important content being too close to the edges. - Text
being too small or excessive. - Weak contrast. - Too many competing
focal points.

Treat these as guidance, not as an automatic rejection. Do not claim to
measure visual quality perfectly.

### 4.5 Export

Allow the user to: - Download the selected thumbnail as PNG or JPEG. -
Copy the title and description. - Copy other generated text fields
individually. - Export a project bundle containing its brief, copy,
prompts, and generated images where practical.

Use YouTube's standard thumbnail dimensions as the target. Keep the
export flow simple and make the selected final version obvious.

## 5. User interface and experience

### Overall layout

Use a clean desktop-first workspace that also works well on tablets and
mobile.

Suggested navigation: - Dashboard - Projects - Settings

Within a project, use a clear workflow/navigation structure: - Brief -
Content - Thumbnail Studio - Export

The thumbnail workspace should give the image the most visual space.
Keep controls accessible without making the interface feel crowded.

### Design principles

-   Premium dark interface by default, with carefully controlled
    contrast.
-   Strong typography and clear hierarchy.
-   Restrained use of accent colors.
-   Generous spacing and clean alignment.
-   Subtle transitions, not distracting animations.
-   High-quality empty, loading, error, and success states.
-   Avoid generic SaaS dashboard styling.
-   Avoid excessive cards, gradients, glassmorphism, and decorative
    charts.
-   Make the product feel like a focused creative tool.

### Interaction details

-   Autosave project edits.
-   Show clear save status.
-   Confirm destructive actions.
-   Preserve work when navigating between project sections.
-   Make copy and download actions easy to discover.
-   Use useful keyboard and accessibility behavior.
-   Do not use fake controls or nonfunctional buttons.

## 6. Project and asset data model

Use a persistent data model. A project should support multiple generated
assets and revisions.

Suggested entities:

### Project

-   `id`
-   `name`
-   `contentType`
-   `brief`
-   `createdAt`
-   `updatedAt`
-   `selectedThumbnailVersionId`

### Project brief

-   `topic`
-   `summary`
-   `talkingPoints`
-   `audience`
-   `tone`
-   `keywords`
-   `referenceLinks`

### Content package

-   `titleIdeas`
-   `selectedTitle`
-   `description`
-   `pinnedComment`
-   `agendaOrChapters`
-   `tags`

### Thumbnail concept

-   `id`
-   `projectId`
-   `name`
-   `creativeDirection`
-   `generationPrompt`
-   `createdAt`

### Thumbnail version

-   `id`
-   `projectId`
-   `conceptId`
-   `imageUrlOrStorageKey`
-   `prompt`
-   `generationSettings`
-   `createdAt`
-   `isSelected`

Adapt the schema to the chosen database and storage provider. Do not
store large image binaries directly in ordinary relational database
rows.

## 7. Technical architecture

Choose a modern, maintainable stack and explain the choice in the
README.

Preferred implementation direction: - **Frontend:** Next.js with
TypeScript and React. - **Styling:** Tailwind CSS with a consistent
component system. - **Backend:** Next.js server-side routes/actions or a
clearly separated API layer. - **Database:** PostgreSQL. - **ORM:**
Prisma or Drizzle. - **Image storage:** an object-storage abstraction;
local development storage is acceptable initially. - **AI:** provider
adapters for text generation and image generation.

Do not hard-code the application to one AI vendor. Keep
provider-specific logic behind interfaces so providers can be changed
without rewriting the product.

Suggested service boundaries: - `TextGenerationProvider` -
`ImageGenerationProvider` - `ProjectRepository` - `AssetStorageProvider`

Keep prompts and model configuration in server-side modules. Validate
inputs and outputs at API boundaries.

If a real external service cannot be configured during development,
implement a clearly labeled mock/development provider. Never present
mock output as a real AI-generated result.

## 8. Security and reliability

-   Keep API keys and secrets exclusively on the server.
-   Use environment variables and provide `.env.example` with names and
    explanations, but no real secrets.
-   Validate and limit uploaded file types and sizes.
-   Sanitize user-provided text where appropriate.
-   Protect project data from accidental cross-user access if
    authentication is implemented.
-   Add sensible request timeouts and error handling.
-   Avoid losing project state when an AI request fails.
-   Do not log API keys, private prompts containing secrets, or uploaded
    file contents unnecessarily.

Authentication should not block the initial local development
experience. If included, keep the authentication implementation
straightforward and document setup.

## 9. Settings

Provide a settings page for: - AI provider configuration status. -
Model/provider selection where supported. - Default thumbnail aspect
ratio. - Default visual preferences. - Storage configuration status.

Do not ask users to paste API keys into an insecure client-side field.
Prefer server environment configuration and clearly document it.

## 10. Out of scope for the first version

Do not expand the initial build into a large creator-management
platform.

Unless explicitly requested later, do not build: - A public channel
website. - A social media scheduler. - Video editing or rendering. - A
livestream broadcasting system. - Analytics dashboards or YouTube
performance predictions. - Automatic publishing to YouTube. - Team
collaboration and complex role management. - A marketplace or template
store.

The first version should excel at the brief → packaging → thumbnail
concepts → image generation/refinement → export workflow.

## 11. Quality bar and acceptance criteria

The build is ready for an initial release when:

1.  A user can create, edit, reopen, and delete a project.
2.  A project can be created with only a topic and minimal description.
3.  The user can generate and edit content packaging.
4.  The user can generate multiple distinct thumbnail concepts.
5.  The user can select a concept and generate an image when a real
    image provider is configured.
6.  The user can refine an image and retain previous versions.
7.  The user can select a final thumbnail and export it.
8.  Project data and generated asset references persist after refresh.
9.  The UI works on desktop, tablet, and mobile.
10. All visible controls work; there are no fake integrations or
    misleading success messages.
11. Errors are actionable and do not destroy existing work.
12. The visual quality is consistent with the premium creative direction
    in this document.

## 12. Codex implementation instructions

Work as an experienced product engineer and designer.

Before implementation: 1. Inspect the existing repository and identify
its framework, conventions, and current state. 2. Reuse working code and
established conventions where sensible. 3. If the repository is empty,
initialize the preferred stack above. 4. Create a concise implementation
plan and identify any external credentials required.

During implementation: 1. Build the application end to end, not just a
static mockup. 2. Prioritize the project workflow and thumbnail studio.
3. Keep components modular and types explicit. 4. Implement real
persistence and real provider calls when credentials are available. 5.
Add clear development fallbacks where credentials are absent. 6. Keep
the interface polished at every stage, including empty and error states.
7. Do not invent successful API responses or claim unavailable
functionality works.

Before completion: 1. Run formatting, linting, type checks, and relevant
tests. 2. Fix errors introduced by the implementation. 3. Verify the
main workflow from project creation through thumbnail export. 4.
Document setup, environment variables, database migration, storage, and
AI provider configuration in the README. 5. List what is fully
implemented, what requires credentials, and any remaining limitations.

## 13. Product principle

The app should make creating a strong YouTube thumbnail feel fast and
enjoyable.

Do not optimize for the number of features. Optimize for the quality of
the creative output, the ease of iteration, and the speed from an idea
to a thumbnail that is ready to upload.
