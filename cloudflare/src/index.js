const ALLOWED_ORIGINS = new Set([
  "https://vortex-prime-emu.com",
  "https://www.vortex-prime-emu.com",
  "http://localhost:1420",
  "https://tauri.localhost",
  "tauri://localhost",
]);

const PLATFORM_DEFINITIONS = Object.freeze([
  { id: "windows", displayName: "Windows" },
  { id: "linux", displayName: "Linux" },
  { id: "steamos", displayName: "SteamOS" },
  { id: "macos", displayName: "macOS" },
]);
const PLATFORM_IDS = new Set(PLATFORM_DEFINITIONS.map((platform) => platform.id));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      return withCors(new Response(null, { status: 204 }), origin);
    }

    try {
      const path = stripPrefix(url.pathname);
      let response;

      if (request.method === "GET" && path === "/health") {
        response = json({ ok: true, service: "modx-api" });
      } else if (request.method === "GET" && path === "/catalogue/version") {
        response = await getCatalogueVersion(env);
      } else if (request.method === "GET" && path === "/catalogue") {
        response = await getCatalogue(request, env);
      } else if (request.method === "GET" && path === "/games") {
        response = await listGames(url, env);
      } else if (request.method === "GET" && path === "/tables") {
        response = await findCatalogueTables(url, env);
      } else if (request.method === "GET" && /^\/tables\/[^/]+\/releases\/latest$/.test(path)) {
        response = await refreshLatestRelease(path.split("/")[2], env);
      } else if (request.method === "GET" && /^\/tables\/[^/]+\/download$/.test(path)) {
        response = json({ error: "ModX does not host table files. Use the listing's GitHub source." }, 410);
      } else if (request.method === "GET" && /^\/emulators\/[a-z0-9._-]+$/.test(path)) {
        response = await findEmulatorCheats(path.split("/")[2], url, env);
      } else if (request.method === "GET" && /^\/emulators\/[^/]+\/download$/.test(path)) {
        response = await downloadEmulatorCheat(path.split("/")[2], env);
      } else if (request.method === "POST" && path === "/admin/games") {
        requireAdmin(request, env);
        response = await createGame(request, env);
      } else if (request.method === "POST" && path === "/admin/tables") {
        response = json({ error: "Direct .CT uploads are no longer supported." }, 410);
      } else if (request.method === "POST" && path === "/community/submit") {
        requireBridge(request, env);
        response = await submitCommunityTable(request, env);
      } else if (request.method === "POST" && path === "/community/emulators/submit") {
        requireBridge(request, env);
        response = await submitEmulatorCheat(request, env);
      } else if (request.method === "POST" && path === "/community/catalogue/submit") {
        requireBridge(request, env);
        response = await submitCatalogueContribution(request, env);
      } else if (request.method === "POST" && path === "/community/resolve-release") {
        requireBridge(request, env);
        response = await resolveCommunityRelease(request, env);
      } else if (request.method === "POST" && path === "/community/reviews") {
        requireBridge(request, env);
        response = await createCommunitySubmissionReview(request, env);
      } else if (request.method === "GET" && /^\/community\/reviews\/[a-f0-9-]{20,80}$/.test(path)) {
        requireBridge(request, env);
        response = await getCommunitySubmissionReview(request, path.split("/")[3], env);
      } else if (request.method === "GET" && path === "/community/my-tables") {
        requireBridge(request, env);
        response = await listUploaderTablesV3(request, env);
      } else if (request.method === "POST" && /^\/community\/tables\/[^/]+\/refresh$/.test(path)) {
        requireBridge(request, env);
        response = await refreshUploaderTable(request, path.split("/")[3], env);
      } else if (request.method === "POST" && /^\/community\/tables\/[^/]+\/report$/.test(path)) {
        requireBridge(request, env);
        response = await reportCommunityTable(request, path.split("/")[3], env);
      } else if (request.method === "POST" && /^\/admin\/tables\/[^/]+\/take-down$/.test(path)) {
        requireAdmin(request, env);
        response = await takeDownTable(request, path.split("/")[3], env);
      } else if (request.method === "PATCH" && /^\/admin\/tables\/[^/]+\/source-status$/.test(path)) {
        requireAdmin(request, env);
        response = await updateSourceStatus(request, path.split("/")[3], env);
      } else if (request.method === "POST" && /^\/admin\/games\/[^/]+\/block$/.test(path)) {
        requireAdmin(request, env);
        response = await blockGame(request, path.split("/")[3], env);
      } else if (request.method === "DELETE" && /^\/admin\/games\/[^/]+\/block$/.test(path)) {
        requireAdmin(request, env);
        response = await unblockGame(path.split("/")[3], env);
      } else if (request.method === "PUT" && /^\/admin\/games\/[^/]+\/eligibility$/.test(path)) {
        requireAdmin(request, env);
        response = await updateGameEligibility(request, path.split("/")[3], env);
      } else if (request.method === "POST" && /^\/admin\/abuse\/[a-f0-9]{64}\/block$/.test(path)) {
        requireAdmin(request, env);
        response = await blockUploader(request, path.split("/")[3], env);
      } else {
        response = json({ error: "Not found" }, 404);
      }

      return withCors(response, origin);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error("Unhandled request error", error);
      return withCors(json({ error: status === 500 ? "Internal server error" : error.message }, status), origin);
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(refreshPublishedReleases(env));
  },
};

async function getCatalogueVersion(env) {
  const metadata = await env.MODX_DB.prepare(
    "SELECT schema_version AS schemaVersion, revision, generated_at AS generatedAt FROM official_catalogue_meta WHERE singleton = 1",
  ).first();
  if (!metadata) throw new HttpError(503, "Official catalogue is not initialized");
  return catalogueJson(metadata, metadata.revision);
}

async function getCatalogue(request, env) {
  const metadata = await env.MODX_DB.prepare(
    "SELECT schema_version AS schemaVersion, revision, generated_at AS generatedAt FROM official_catalogue_meta WHERE singleton = 1",
  ).first();
  if (!metadata) throw new HttpError(503, "Official catalogue is not initialized");
  const etag = `"${metadata.revision}"`;
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: catalogueHeaders(etag) });
  }

  const [gameRows, identifierRows, executableRows, distributionRows, trainerRows] = await env.MODX_DB.batch([
    env.MODX_DB.prepare(
      "SELECT id AS gameId, name, support_state AS supportState, support_reason AS supportReason, engine FROM official_catalogue_games ORDER BY id",
    ),
    env.MODX_DB.prepare(
      "SELECT game_id AS gameId, source, source_game_id AS sourceGameId FROM official_catalogue_identifiers ORDER BY game_id, source",
    ),
    env.MODX_DB.prepare(
      "SELECT game_id AS gameId, executable_name AS executableName FROM official_catalogue_executables ORDER BY game_id, executable_name",
    ),
    env.MODX_DB.prepare(
      "SELECT game_id AS gameId, source, supported, reason FROM official_catalogue_distributions ORDER BY game_id, source",
    ),
    env.MODX_DB.prepare(
      "SELECT game_id AS gameId, definition_json AS definitionJson FROM official_catalogue_trainers ORDER BY game_id, trainer_version",
    ),
  ]);
  const games = new Map(gameRows.results.map((row) => [row.gameId, {
    gameId: row.gameId,
    name: row.name,
    identifiers: {},
    executables: [],
    support: { state: row.supportState, reason: row.supportReason },
    distributions: {},
    trainers: [],
    engine: row.engine,
  }]));
  for (const row of identifierRows.results) {
    const game = games.get(row.gameId);
    if (game) game.identifiers[row.source] = row.sourceGameId;
  }
  for (const row of executableRows.results) games.get(row.gameId)?.executables.push(row.executableName);
  for (const row of distributionRows.results) {
    const game = games.get(row.gameId);
    if (game) game.distributions[row.source] = { supported: Boolean(row.supported), reason: row.reason };
  }
  for (const row of trainerRows.results) {
    const game = games.get(row.gameId);
    if (!game) continue;
    try { game.trainers.push(JSON.parse(row.definitionJson)); }
    catch { throw new HttpError(500, `Invalid trainer manifest for ${row.gameId}`); }
  }
  return catalogueJson({ ...metadata, games: [...games.values()] }, metadata.revision);
}

function catalogueHeaders(etag) {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=300",
    "Cloudflare-CDN-Cache-Control": "public, max-age=300",
    "ETag": `"${etag.replaceAll('"', '')}"`,
    "X-Content-Type-Options": "nosniff",
  };
}

function catalogueJson(value, revision) {
  return new Response(JSON.stringify(value), { status: 200, headers: catalogueHeaders(revision) });
}

async function findEmulatorCheats(gameId, url, env) {
  if (!validEmulatorGameId(gameId)) throw new HttpError(400, "A valid emulator game ID is required");
  const repositoryCheats = await listRepositoryEmulatorCheats(gameId, env);
  const { results } = await env.MODX_DB.prepare(
    `SELECT id, game_id AS gameId, title, platform, emulator, version,
            original_filename AS filename, sha256, file_size AS fileSize,
            cheat_count AS cheatCount, created_at AS createdAt
     FROM emulator_cheat_releases
     WHERE game_id = ?1 AND status = 'published'
     ORDER BY created_at DESC`,
  ).bind(gameId).all();
  const cheats = new Map(results.map((cheat) => [cheat.id, cheat]));
  for (const cheat of repositoryCheats) if (!cheats.has(cheat.id)) cheats.set(cheat.id, cheat);
  return json({
    category: "emulators",
    gameId,
    cheats: [...cheats.values()].map((cheat) => ({
      ...cheat,
      downloadUrl: `${url.origin}${url.pathname.replace(/\/emulators\/.+$/, "")}/emulators/${encodeURIComponent(cheat.id)}/download`,
    })),
  });
}

async function listRepositoryEmulatorCheats(gameId, env) {
  requireGitHubConfiguration(env);
  const folder = `emulators/${gameId}`;
  const response = await fetch(`${githubContentsUrl(env, folder)}?ref=${encodeURIComponent(env.GITHUB_BRANCH || "main")}`, {
    headers: githubHeaders(env),
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) {
    await hideRemovedRepositoryEmulatorCheats(gameId, env);
    return [];
  }
  if (!response.ok) {
    console.error("GitHub emulator catalogue lookup failed", { status: response.status, gameId });
    throw new HttpError(502, "The emulator cheat catalogue is temporarily unavailable");
  }
  const files = await response.json();
  if (!Array.isArray(files)) throw new HttpError(502, "The emulator cheat catalogue could not be read");
  const cheats = [];
  for (const file of files) {
    if (file.type !== "file" || !file.name?.endsWith(".json") || !file.download_url
      || !/^[a-f0-9-]{36}\.json$/i.test(file.name) || file.size < 1 || file.size > 2 * 1024 * 1024) continue;
    try {
      const source = await fetch(file.download_url, { signal: AbortSignal.timeout(15000) });
      if (!source.ok) continue;
      const bytes = await source.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > 2 * 1024 * 1024) continue;
      const text = new TextDecoder().decode(bytes);
      const catalog = JSON.parse(text);
      if (!validEmulatorCatalog(catalog, gameId)) continue;
      const id = file.name.slice(0, -5).toLowerCase();
      const cheat = {
        id,
        gameId,
        title: cleanText(catalog.game.title, 160),
        platform: cleanText(catalog.game.platform, 40),
        emulator: cleanText(catalog.emulator, 80),
        version: cleanText(catalog.version, 60) || cleanText(catalog.game.version, 60) || "Community release",
        filename: safeFilename(file.name),
        sha256: toHex(await crypto.subtle.digest("SHA-256", bytes)),
        fileSize: bytes.byteLength,
        cheatCount: catalog.cheats.length,
        contributorName: cleanText(catalog.contributor, 100) || null,
        createdAt: file.updated_at || null,
      };
      await indexRepositoryEmulatorCheat(cheat, file, gameId, env);
      cheats.push(cheat);
    } catch (error) {
      console.warn("Skipping invalid repository emulator cheat file", { gameId, filename: file.name, message: error.message });
    }
  }
  const activePaths = cheats.map((cheat) => `emulators/${gameId}/${cheat.id}.json`);
  await hideRemovedRepositoryEmulatorCheats(gameId, env, activePaths);
  return cheats;
}

function validEmulatorCatalog(catalog, expectedGameId) {
  const game = catalog?.game;
  return catalog?.schemaVersion === 1
    && catalog?.offlineOnly === true
    && cleanText(game?.id, 80) === expectedGameId
    && Boolean(cleanText(game?.title, 160))
    && Boolean(cleanText(game?.platform, 40))
    && Boolean(cleanText(catalog?.emulator, 80))
    && Array.isArray(catalog?.cheats) && catalog.cheats.length > 0 && catalog.cheats.length <= 500
    && catalog.cheats.every((cheat) => Boolean(cleanText(cheat?.id, 80))
      && Boolean(cleanText(cheat?.name, 160)) && Array.isArray(cheat?.codes));
}

async function indexRepositoryEmulatorCheat(cheat, file, gameId, env) {
  await env.MODX_DB.prepare(
    `INSERT INTO emulator_cheat_releases
     (id, game_id, title, platform, emulator, version, original_filename, github_path,
      github_sha, github_download_url, sha256, file_size, cheat_count, contributor_name,
      uploader_abuse_key, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'repository', 'published')
     ON CONFLICT(id) DO UPDATE SET
      game_id = excluded.game_id, title = excluded.title, platform = excluded.platform,
      emulator = excluded.emulator, version = excluded.version, original_filename = excluded.original_filename,
      github_path = excluded.github_path, github_sha = excluded.github_sha,
      github_download_url = excluded.github_download_url, sha256 = excluded.sha256,
      file_size = excluded.file_size, cheat_count = excluded.cheat_count,
      contributor_name = excluded.contributor_name, status = 'published'`,
  ).bind(cheat.id, gameId, cheat.title, cheat.platform, cheat.emulator, cheat.version, cheat.filename,
    `emulators/${gameId}/${file.name}`, file.sha, file.download_url, cheat.sha256, cheat.fileSize,
    cheat.cheatCount, cheat.contributorName).run();
}

async function hideRemovedRepositoryEmulatorCheats(gameId, env, activePaths = []) {
  const statement = activePaths.length
    ? env.MODX_DB.prepare(
        `UPDATE emulator_cheat_releases SET status = 'taken_down'
         WHERE game_id = ?1 AND uploader_abuse_key = 'repository' AND status = 'published'
           AND github_path NOT IN (${activePaths.map((_, index) => `?${index + 2}`).join(",")})`,
      ).bind(gameId, ...activePaths)
    : env.MODX_DB.prepare(
        `UPDATE emulator_cheat_releases SET status = 'taken_down'
         WHERE game_id = ?1 AND uploader_abuse_key = 'repository' AND status = 'published'`,
      ).bind(gameId);
  await statement.run();
}

async function downloadEmulatorCheat(id, env) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new HttpError(400, "A valid emulator cheat ID is required");
  const record = await env.MODX_DB.prepare(
    `SELECT github_download_url AS downloadUrl, original_filename AS filename
     FROM emulator_cheat_releases WHERE id = ?1 AND status = 'published'`,
  ).bind(id).first();
  if (!record) throw new HttpError(404, "Emulator cheat not found");
  return streamEmulatorCheat(record.downloadUrl, record.filename);
}

async function streamEmulatorCheat(downloadUrl, filename) {
  const source = await fetch(downloadUrl, { signal: AbortSignal.timeout(15000) });
  if (!source.ok || !source.body) throw new HttpError(502, "The emulator cheat file is temporarily unavailable");
  return new Response(source.body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeFilename(filename)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function submitEmulatorCheat(request, env) {
  const form = await request.formData();
  if (String(form.get("offlineOnlyConfirmed")).toLowerCase() !== "true") {
    throw new HttpError(400, "Confirm that this cheat is for offline or single-player use only.");
  }
  const uploaderAbuseKey = cleanAbuseKey(form.get("uploaderAbuseKey"));
  if (!uploaderAbuseKey) throw new HttpError(400, "Uploader abuse protection is missing.");
  const blocked = await env.MODX_DB.prepare("SELECT 1 AS blocked FROM abuse_blocks WHERE uploader_abuse_key = ?1")
    .bind(uploaderAbuseKey).first();
  if (blocked) throw new HttpError(403, "This account cannot publish emulator cheats.");
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".json")) throw new HttpError(400, "Upload a JSON emulator cheat file.");
  if (!file.size || file.size > 2 * 1024 * 1024) throw new HttpError(400, "The JSON cheat file must be from 1 byte to 2 MB.");
  const bytes = await file.arrayBuffer();
  let catalog;
  try { catalog = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new HttpError(400, "The uploaded cheat file is not valid JSON."); }
  const game = catalog?.game;
  const gameId = cleanText(game?.id, 80);
  if (!validEmulatorGameId(gameId) || cleanText(form.get("gameId"), 80) !== gameId) {
    throw new HttpError(400, "The uploaded file's game ID must match its selected emulator game ID.");
  }
  if (catalog.schemaVersion !== 1 || !cleanText(game?.title, 160) || !cleanText(game?.platform, 40) || !cleanText(catalog.emulator, 80)) {
    throw new HttpError(400, "The JSON file must include schemaVersion 1, game title, platform, and emulator.");
  }
  if (!Array.isArray(catalog.cheats) || !catalog.cheats.length || catalog.cheats.length > 500 || catalog.cheats.some((cheat) => !cleanText(cheat?.id, 80) || !cleanText(cheat?.name, 160) || !Array.isArray(cheat?.codes))) {
    throw new HttpError(400, "The JSON file must contain named cheats with code entries.");
  }
  const uploaderTitle = cleanText(form.get("contributorName"), 100) || null;
  const version = cleanText(form.get("version"), 60) || cleanText(game.version, 60) || "Community release";
  const filename = safeFilename(file.name);
  const id = crypto.randomUUID();
  const githubPath = `emulators/${gameId}/${id}.json`;
  const sha256 = toHex(await crypto.subtle.digest("SHA-256", bytes));
  const githubFile = await createGitHubFile(env, { path: githubPath, bytes, message: `Add emulator cheat catalog for ${gameId} (${version})` });
  try {
    await env.MODX_DB.prepare(
      `INSERT INTO emulator_cheat_releases
       (id, game_id, title, platform, emulator, version, original_filename, github_path,
        github_sha, github_download_url, sha256, file_size, cheat_count, contributor_name,
        uploader_abuse_key, status)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 'published')`,
    ).bind(id, gameId, cleanText(game.title, 160), cleanText(game.platform, 40), cleanText(catalog.emulator, 80), version,
      filename, githubPath, githubFile.sha, githubFile.downloadUrl, sha256, file.size, catalog.cheats.length,
      uploaderTitle, uploaderAbuseKey).run();
  } catch (error) {
    await deleteGitHubFile(env, githubPath, githubFile.sha, `Rollback failed emulator catalog ${id}`);
    throw error;
  }
  return json({ id, gameId, version, sha256, fileSize: file.size, cheatCount: catalog.cheats.length, status: "published" }, 201);
}

function validEmulatorGameId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 80
    && /^[a-z0-9][a-z0-9._-]*$/.test(value);
}

function stripPrefix(pathname) {
  return pathname.startsWith("/api/modx")
    ? pathname.slice("/api/modx".length) || "/"
    : pathname;
}

const V3_TABLE_PROJECTION = `SELECT tr.id, tr.game_id AS gameId, g.title AS gameTitle, tr.version,
  tr.game_executable_sha256 AS gameFingerprint, tr.contributor_name AS authorName,
  tr.source_url AS sourceUrl, tr.repository_url AS repositoryUrl, tr.table_path AS tablePath,
  tr.original_source_url AS originalSourceUrl, tr.source_status AS sourceStatus,
  tr.maintenance_mode AS maintenanceMode, tr.created_at AS createdAt, tr.updated_at AS updatedAt,
  tr.original_author_name AS originalAuthorName, tr.github_owner AS githubOwner, tr.github_repo AS githubRepo,
  tr.release_url AS releaseUrl, tr.release_tag AS releaseTag, tr.github_release_id AS githubReleaseId,
  tr.release_commit_sha AS releaseCommitSha, tr.release_published_at AS releasePublishedAt,
  tr.release_checked_at AS releaseCheckedAt, tr.release_asset_id AS releaseAssetId,
  tr.release_asset_name AS releaseAssetName, tr.release_asset_url AS releaseAssetUrl,
  tr.release_asset_digest AS releaseAssetDigest,
  trpe.executable_name AS gameExecutable
  FROM table_releases tr JOIN games g ON g.id = tr.game_id
  JOIN table_release_platform_executables trpe ON trpe.table_release_id = tr.id AND trpe.platform_id = 'windows'`;

function v3TableRecord(row) {
  const releaseUrl = row.releaseUrl || row.sourceUrl;
  const source = releaseUrl ? { provider: "github", url: releaseUrl, releaseUrl,
    repositoryUrl: row.repositoryUrl, owner: row.githubOwner, repository: row.githubRepo,
    tag: row.releaseTag || row.version, version: row.releaseTag || row.version } : null;
  let originalSource = null;
  if (row.originalSourceUrl) {
    try { originalSource = parseGitHubSource({ provider: "github", url: row.originalSourceUrl }); } catch {}
  }
  return { id: row.id, gameId: row.gameId, gameTitle: row.gameTitle, gameExecutable: row.gameExecutable,
    gameFingerprint: row.gameFingerprint, author: { name: row.authorName },
    originalAuthor: { name: row.originalAuthorName || row.authorName },
    github: source ? { repositoryUrl: source.repositoryUrl, releaseUrl: source.releaseUrl,
      owner: source.owner, repository: source.repository, tag: source.tag } : null,
    version: row.releaseTag || row.version, release: source ? { tag: source.tag,
      releaseId: row.githubReleaseId, commitSha: row.releaseCommitSha, publishedAt: row.releasePublishedAt,
      checkedAt: row.releaseCheckedAt, asset: row.releaseAssetId ? { id: row.releaseAssetId,
        name: row.releaseAssetName, downloadUrl: row.releaseAssetUrl, digest: row.releaseAssetDigest || null } : null } : null,
    source, originalSource, sourceStatus: row.sourceStatus, maintenanceMode: row.maintenanceMode,
    createdAt: row.createdAt, updatedAt: row.updatedAt };
}

async function findCatalogueTables(url, env) {
  const executable = normalizeExecutable(url.searchParams.get("executable"));
  if (!executable) throw new HttpError(400, "executable is required");
  const { results } = await env.MODX_DB.prepare(`${V3_TABLE_PROJECTION}
    WHERE trpe.normalized_executable = ?1 AND tr.status = 'published'
      AND NOT EXISTS (SELECT 1 FROM blocked_games bg WHERE bg.game_id = g.id)
    ORDER BY tr.updated_at DESC`).bind(executable).all();
  return json({ schemaVersion: 3, tables: results.map(v3TableRecord) });
}

async function listUploaderTablesV3(request, env) {
  const key = cleanAbuseKey(request.headers.get("X-ModX-Uploader-Key"));
  if (!key) throw new HttpError(401, "Uploader identity is missing");
  const { results } = await env.MODX_DB.prepare(`${V3_TABLE_PROJECTION}
    WHERE tr.uploader_abuse_key = ?1 ORDER BY tr.created_at DESC`).bind(key).all();
  return json({ schemaVersion: 3, tables: results.map(v3TableRecord) });
}

async function refreshUploaderTable(request, id, env) {
  const key = cleanAbuseKey(request.headers.get("X-ModX-Uploader-Key"));
  if (!key) throw new HttpError(401, "Uploader identity is missing");
  const listing = await env.MODX_DB.prepare(
    "SELECT id FROM table_releases WHERE id=?1 AND uploader_abuse_key=?2 AND status='published'",
  ).bind(id, key).first();
  if (!listing) throw new HttpError(404, "Table not found");
  return refreshLatestRelease(id, env);
}

async function refreshPublishedReleases(env) {
  const { results } = await env.MODX_DB.prepare(
    `SELECT id FROM table_releases
     WHERE status='published' AND release_url IS NOT NULL
     ORDER BY COALESCE(release_checked_at, '1970-01-01') ASC LIMIT 50`,
  ).all();
  for (const listing of results) {
    try {
      await refreshLatestRelease(listing.id, env);
    } catch (error) {
      console.warn("Automatic ModX release refresh failed", listing.id, error?.message || error);
    }
  }
}

async function updateSourceStatus(request, id, env) {
  const body = await request.json().catch(() => null);
  if (!body || !["available", "unavailable"].includes(body.sourceStatus)) {
    throw new HttpError(400, "sourceStatus must be available or unavailable");
  }
  const result = await env.MODX_DB.prepare(
    "UPDATE table_releases SET source_status=?1, updated_at=CURRENT_TIMESTAMP WHERE id=?2",
  ).bind(body.sourceStatus, id).run();
  if (!result.meta?.changes) throw new HttpError(404, "Table not found");
  return json({ id, sourceStatus: body.sourceStatus });
}

async function listUploaderTables(request, env) {
  const uploaderAbuseKey = cleanAbuseKey(request.headers.get("X-ModX-Uploader-Key"));
  if (!uploaderAbuseKey) throw new HttpError(401, "Uploader identity is missing");

  const { results } = await env.MODX_DB.prepare(
    `SELECT tr.id, tr.version, tr.original_filename AS filename, tr.sha256,
            tr.file_size AS fileSize, tr.notes, tr.contributor_name AS contributorName,
            tr.status, tr.service_scope AS serviceScope,
            tr.future_service_support AS futureServiceSupport,
            tr.maintenance_policy AS maintenancePolicy,
            tr.download_url AS downloadUrl,
            tr.community_readme_download_url AS communityReadmeDownloadUrl,
            tr.created_at AS createdAt, g.id AS gameId, g.title AS gameTitle
     FROM table_releases tr
     JOIN games g ON g.id = tr.game_id
     WHERE tr.uploader_abuse_key = ?1
     ORDER BY tr.created_at DESC`
  ).bind(uploaderAbuseKey).all();

  const metadataByRelease = new Map(results.map((table) => [table.id, {
    supportedPlatforms: [], executables: {}, services: [],
  }]));
  for (let offset = 0; offset < results.length; offset += 50) {
    const releases = results.slice(offset, offset + 50);
    if (!releases.length) continue;
    const placeholders = releases.map((_, index) => `?${index + 1}`).join(",");
    const bindings = releases.map((table) => table.id);
    const platformRows = await env.MODX_DB.prepare(
      `SELECT table_release_id AS tableReleaseId, platform_id AS platformId,
              executable_name AS executableName
       FROM table_release_platform_executables
       WHERE table_release_id IN (${placeholders})
       ORDER BY table_release_id, platform_id`
    ).bind(...bindings).all();
    for (const row of platformRows.results) {
      const metadata = metadataByRelease.get(row.tableReleaseId);
      if (!metadata) continue;
      if (!metadata.supportedPlatforms.includes(row.platformId)) metadata.supportedPlatforms.push(row.platformId);
      metadata.executables[row.platformId] = row.executableName;
    }
    const serviceRows = await env.MODX_DB.prepare(
      `SELECT table_release_id AS tableReleaseId, service_name AS serviceName
       FROM table_release_services
       WHERE table_release_id IN (${placeholders})
       ORDER BY table_release_id, service_name`
    ).bind(...bindings).all();
    for (const row of serviceRows.results) {
      const metadata = metadataByRelease.get(row.tableReleaseId);
      if (metadata && !metadata.services.includes(row.serviceName)) metadata.services.push(row.serviceName);
    }
  }

  return json({
    tables: results.map((table) => ({
      ...table,
      futureServiceSupport: Boolean(table.futureServiceSupport),
      listedInCommunity: table.maintenancePolicy === "community" && table.status === "published",
      ...metadataByRelease.get(table.id),
    })),
  });
}

async function listGames(url, env) {
  const query = cleanText(url.searchParams.get("q"), 120);
  const statement = query
    ? env.MODX_DB.prepare(
        `SELECT g.id, g.title, g.steamgriddb_id AS steamGridDbId, g.artwork_url AS artworkUrl,
                GROUP_CONCAT(ge.executable_name, '|') AS executables
         FROM games g LEFT JOIN game_executables ge ON ge.game_id = g.id
         WHERE g.normalized_title LIKE ?1
         GROUP BY g.id ORDER BY g.title LIMIT 50`,
      ).bind(`%${normalize(query)}%`)
    : env.MODX_DB.prepare(
        `SELECT g.id, g.title, g.steamgriddb_id AS steamGridDbId, g.artwork_url AS artworkUrl,
                GROUP_CONCAT(ge.executable_name, '|') AS executables
         FROM games g LEFT JOIN game_executables ge ON ge.game_id = g.id
         GROUP BY g.id ORDER BY g.title LIMIT 100`,
      );
  const { results } = await statement.all();
  return json({ games: results.map(mapGame) });
}

async function findTables(url, env) {
  const executable = normalizeExecutable(url.searchParams.get("executable"));
  const steamGridDbId = positiveInteger(url.searchParams.get("steamGridDbId"));
  const platform = cleanText(url.searchParams.get("platform"), 20) || "windows";
  if (!executable && !steamGridDbId) throw new HttpError(400, "executable or steamGridDbId is required");
  if (!PLATFORM_IDS.has(platform)) throw new HttpError(400, "Select a valid platform");

  const projection =
    `SELECT DISTINCT tr.id, tr.version, tr.original_filename AS filename, tr.sha256,
            tr.file_size AS fileSize, tr.notes, tr.contributor_name AS contributorName,
            tr.service_scope AS serviceScope,
            tr.game_executable_sha256 AS gameExecutableSha256,
            tr.game_executable_file_size AS gameExecutableFileSize,
            tr.future_service_support AS futureServiceSupport,
            tr.maintenance_policy AS maintenancePolicy,
            tr.community_readme_download_url AS communityReadmeDownloadUrl,
            tr.created_at AS createdAt, g.id AS gameId, g.title AS gameTitle,
            g.artwork_url AS artworkUrl
     FROM table_releases tr
     JOIN games g ON g.id = tr.game_id`;
  const statement = executable
    ? env.MODX_DB.prepare(
        `${projection}
         JOIN table_release_platform_executables trpe ON trpe.table_release_id = tr.id
         WHERE trpe.normalized_executable = ?1
           AND trpe.platform_id = ?2
           AND tr.status = 'published'
           AND tr.maintenance_policy = 'community'
           AND NOT EXISTS (SELECT 1 FROM blocked_games bg WHERE bg.game_id = g.id)
         ORDER BY tr.created_at DESC`,
      ).bind(executable, platform)
    : env.MODX_DB.prepare(
        `${projection}
         WHERE g.steamgriddb_id = ?1
           AND EXISTS (
             SELECT 1 FROM table_release_platform_executables trpe
             WHERE trpe.table_release_id = tr.id AND trpe.platform_id = ?2
           )
           AND tr.status = 'published'
           AND tr.maintenance_policy = 'community'
           AND NOT EXISTS (SELECT 1 FROM blocked_games bg WHERE bg.game_id = g.id)
         ORDER BY tr.created_at DESC`,
      ).bind(steamGridDbId, platform);
  const { results } = await statement.all();
  const metadataByRelease = new Map(results.map((table) => [table.id, { supportedPlatforms: [], executables: {}, services: [] }]));
  for (let offset = 0; offset < results.length; offset += 50) {
    const releases = results.slice(offset, offset + 50);
    const placeholders = releases.map((_, index) => `?${index + 1}`).join(",");
    const metadata = await env.MODX_DB.prepare(
      `SELECT table_release_id AS tableReleaseId, platform_id AS platformId, executable_name AS executableName
       FROM table_release_platform_executables
       WHERE table_release_id IN (${placeholders})
       ORDER BY table_release_id, platform_id`,
    ).bind(...releases.map((table) => table.id)).all();
    for (const row of metadata.results) {
      const release = metadataByRelease.get(row.tableReleaseId);
      if (!release) continue;
      if (!release.supportedPlatforms.includes(row.platformId)) release.supportedPlatforms.push(row.platformId);
      if (!(row.platformId in release.executables)) release.executables[row.platformId] = row.executableName;
    }
    const serviceMetadata = await env.MODX_DB.prepare(
      `SELECT table_release_id AS tableReleaseId, service_name AS serviceName
       FROM table_release_services
       WHERE table_release_id IN (${placeholders})
       ORDER BY table_release_id, service_name`,
    ).bind(...releases.map((table) => table.id)).all();
    for (const row of serviceMetadata.results) {
      const release = metadataByRelease.get(row.tableReleaseId);
      if (release && !release.services.includes(row.serviceName)) release.services.push(row.serviceName);
    }
  }
  return json({
    tables: results.map((table) => ({
      ...table,
      futureServiceSupport: Boolean(table.futureServiceSupport),
      ...metadataByRelease.get(table.id),
      status: "Published",
      usePolicy: "Offline/single-player use only",
      downloadUrl: `${url.origin}${url.pathname.replace(/\/tables$/, "")}/tables/${encodeURIComponent(table.id)}/download`,
      reportAction: "Report table",
      reportUrl: `https://vortex-prime-emu.com/api/modx/tables/${encodeURIComponent(table.id)}/report`,
      reportReasons: [
        { id: "online_or_multiplayer_cheating", label: "Online or multiplayer cheating" },
        { id: "malware_or_unsafe_code", label: "Malware or unsafe code" },
        { id: "stolen_or_misleading", label: "Stolen or misleading table" },
        { id: "other", label: "Other" },
      ],
    })),
  });
}

async function downloadTable(id, env) {
  const row = await env.MODX_DB.prepare(
    `SELECT tr.download_url AS downloadUrl, tr.original_filename AS filename
     FROM table_releases tr
     WHERE tr.id = ?1 AND tr.status = 'published'
       AND tr.maintenance_policy = 'community'
       AND NOT EXISTS (SELECT 1 FROM blocked_games bg WHERE bg.game_id = tr.game_id)`,
  ).bind(id).first();
  if (!row) throw new HttpError(404, "Table not found");
  const source = await fetch(row.downloadUrl, { signal: AbortSignal.timeout(15000) });
  if (!source.ok || !source.body) throw new HttpError(502, "The table file is temporarily unavailable");
  return new Response(source.body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeFilename(row.filename)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function createGame(request, env) {
  const body = await readJson(request);
  const title = cleanText(body.title, 160);
  if (!title) throw new HttpError(400, "title is required");
  const steamGridDbId = Number.isInteger(body.steamGridDbId) ? body.steamGridDbId : null;
  const artworkUrl = validArtworkUrl(body.artworkUrl);
  const executables = uniqueExecutables(body.executables);
  if (!executables.length) throw new HttpError(400, "At least one game executable is required");

  const gameId = crypto.randomUUID();
  const statements = [
    env.MODX_DB.prepare(
      `INSERT INTO games (id, title, normalized_title, steamgriddb_id, artwork_url)
       VALUES (?1, ?2, ?3, ?4, ?5)`,
    ).bind(gameId, title, normalize(title), steamGridDbId, artworkUrl),
    ...executables.map((executable) => env.MODX_DB.prepare(
      `INSERT INTO game_executables
       (id, game_id, executable_name, normalized_executable) VALUES (?1, ?2, ?3, ?4)`,
    ).bind(crypto.randomUUID(), gameId, executable, normalizeExecutable(executable))),
  ];
  await env.MODX_DB.batch(statements);
  return json({ id: gameId, title, steamGridDbId, artworkUrl, executables }, 201);
}

async function uploadTable(request, env) {
  const form = await request.formData();
  return uploadTableForm(form, env, "published");
}

async function createCommunitySubmissionReview(request, env) {
  const body = await readJson(request);
  const uploaderAbuseKey = cleanAbuseKey(body.uploaderAbuseKey);
  if (!uploaderAbuseKey) throw new HttpError(400, "Uploader abuse protection is missing.");
  await assertUploaderMayPublish(uploaderAbuseKey, env);
  const recent = await env.MODX_DB.prepare(
    "SELECT COUNT(*) AS count FROM submission_reviews WHERE uploader_abuse_key=?1 AND created_at > datetime('now', '-1 hour')",
  ).bind(uploaderAbuseKey).first();
  if (Number(recent?.count || 0) >= 8) throw new HttpError(429, "Too many verification requests. Try again later.");

  const executableName = safeExecutableIdentifier(body.gameExecutable);
  const fingerprint = String(body.gameFingerprint || "").toLowerCase();
  if (!executableName || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new HttpError(400, "Game executable metadata is invalid.");
  const title = titleFromExecutable(executableName);
  if (!title) throw new HttpError(400, "The game name could not be derived from the executable.");
  const source = parseGitHubSource(body.source);
  const verifiedRelease = await verifyGitHubRelease(source, env, body.releaseAssetId, true);
  const maintenanceMode = parseCommunityMaintenanceMode(body.maintenanceMode);
  const gameId = await ensureCommunityGame(env, title, executableName);
  const reviewId = await enqueueSubmissionReview(env, {
    reviewType: "initial", uploaderAbuseKey, gameId, executableName, fingerprint,
    gameExecutableSize: Number(body.gameExecutableSize) || null, maintenanceMode, source, verifiedRelease,
  });
  return json({ review: await readSubmissionReview(env, reviewId) }, 202);
}

async function getCommunitySubmissionReview(request, reviewId, env) {
  const uploaderAbuseKey = cleanAbuseKey(request.headers.get("X-ModX-Uploader-Key"));
  if (!uploaderAbuseKey) throw new HttpError(401, "Uploader identity is missing");
  const review = await env.MODX_DB.prepare(
    "SELECT * FROM submission_reviews WHERE id=?1 AND uploader_abuse_key=?2",
  ).bind(reviewId, uploaderAbuseKey).first();
  if (!review) throw new HttpError(404, "Submission review not found");
  return json({ review: publicReviewRecord(review) });
}

async function enqueueSubmissionReview(env, input) {
  const reviewId = crypto.randomUUID();
  await env.MODX_DB.prepare(`INSERT INTO submission_reviews
    (id, listing_id, listing_draft_id, review_type, uploader_abuse_key, game_id, game_executable,
     game_fingerprint, game_executable_size, maintenance_mode, repository_owner, repository_name,
     repository_url, release_url, release_id, release_tag, release_commit_sha, release_published_at,
     asset_id, asset_name, asset_url, asset_size)
    VALUES (?1, ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
            ?18, ?19, ?20, ?21)`)
    .bind(reviewId, input.listingId || null, input.reviewType, input.uploaderAbuseKey, input.gameId,
      input.executableName, input.fingerprint, input.gameExecutableSize, input.maintenanceMode,
      input.source.owner, input.source.repository, input.source.repositoryUrl, input.verifiedRelease.releaseUrl,
      input.verifiedRelease.releaseId, input.verifiedRelease.tag, input.verifiedRelease.commitSha,
      input.verifiedRelease.publishedAt, input.verifiedRelease.asset.id, input.verifiedRelease.asset.name,
      input.verifiedRelease.asset.downloadUrl, input.verifiedRelease.asset.size).run();
  await env.SUBMISSION_REVIEW_QUEUE.send({ reviewId });
  return reviewId;
}

async function readSubmissionReview(env, reviewId) {
  const review = await env.MODX_DB.prepare("SELECT * FROM submission_reviews WHERE id=?1").bind(reviewId).first();
  if (!review) throw new HttpError(404, "Submission review not found");
  return publicReviewRecord(review);
}

function publicReviewRecord(review) {
  return { id: review.id, status: review.status, stage: review.stage, decision: review.decision || null,
    confidence: review.confidence == null ? null : Number(review.confidence),
    reasons: parseStoredArray(review.reasons_json), flags: parseStoredArray(review.flags_json),
    checks: parseStoredArray(review.checks_json), releaseId: review.release_id, releaseTag: review.release_tag,
    assetId: review.asset_id, assetName: review.asset_name, assetSha256: review.asset_sha256 || null,
    createdAt: review.created_at, completedAt: review.completed_at || null };
}

function parseStoredArray(value) {
  try { const parsed = JSON.parse(value || "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}

function parseCommunityMaintenanceMode(value) {
  const mode = value === "community" ? "community" : value === "author" ? "author" : null;
  if (!mode) throw new HttpError(400, "Choose a valid maintenance mode.");
  return mode;
}

async function assertUploaderMayPublish(uploaderAbuseKey, env) {
  const blockedUploader = await env.MODX_DB.prepare(
    "SELECT 1 AS blocked FROM abuse_blocks WHERE uploader_abuse_key = ?1",
  ).bind(uploaderAbuseKey).first();
  if (blockedUploader) throw new HttpError(403, "This account cannot publish community tables.");
}

async function requireApprovedSubmissionReview(env, reviewId, expected) {
  if (!/^[a-f0-9-]{20,80}$/i.test(String(reviewId || ""))) throw new HttpError(400, "Complete Mod X Submission Verification before publishing.");
  const review = await env.MODX_DB.prepare("SELECT * FROM submission_reviews WHERE id=?1").bind(reviewId).first();
  if (!review || review.status !== "completed" || review.decision !== "pass" || review.consumed_at
      || review.review_type !== "initial" || review.uploader_abuse_key !== expected.uploaderAbuseKey
      || review.game_id !== expected.gameId || review.game_executable !== expected.executableName
      || review.game_fingerprint !== expected.fingerprint || review.maintenance_mode !== expected.maintenanceMode
      || review.repository_owner !== expected.source.owner || review.repository_name !== expected.source.repository
      || review.release_id !== expected.verifiedRelease.releaseId || review.release_tag !== expected.verifiedRelease.tag
      || review.asset_id !== expected.verifiedRelease.asset.id || !/^[a-f0-9]{64}$/.test(String(review.asset_sha256 || ""))) {
    throw new HttpError(409, "This submission does not have a current PASS verification for the selected game and Release.");
  }
  return review;
}

async function submitCommunityTable(request, env) {
  if (!String(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Community submissions must use JSON; file uploads are not accepted.");
  }
  const body = await request.json().catch(() => null);
  if (!body || body.offlineOnlyConfirmed !== true) {
    throw new HttpError(400, "Confirm that this table is for offline or single-player use only.");
  }
  const uploaderAbuseKey = cleanAbuseKey(body.uploaderAbuseKey);
  if (!uploaderAbuseKey) throw new HttpError(400, "Uploader abuse protection is missing.");
  await assertUploaderMayPublish(uploaderAbuseKey, env);
  const executableName = safeExecutableIdentifier(body.gameExecutable);
  const fingerprint = String(body.gameFingerprint || "").toLowerCase();
  if (!executableName || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new HttpError(400, "Game executable metadata is invalid.");
  const title = titleFromExecutable(executableName);
  if (!title) throw new HttpError(400, "The game name could not be derived from the executable.");
  const source = parseGitHubSource(body.source);
  const verifiedRelease = await verifyGitHubRelease(source, env, body.releaseAssetId, true);
  const maintenanceMode = parseCommunityMaintenanceMode(body.maintenanceMode);
  const authorName = cleanText(body.author?.name || body.originalAuthorName, 100) || "Community";
  const gameId = await ensureCommunityGame(env, title, executableName);
  const approvedReview = await requireApprovedSubmissionReview(env, body.reviewId, {
    uploaderAbuseKey, gameId, executableName, fingerprint, maintenanceMode, source, verifiedRelease,
  });
  const releaseId = crypto.randomUUID();
  await env.MODX_DB.batch([
    env.MODX_DB.prepare(
      `INSERT INTO table_releases
       (id, game_id, version, object_key, original_filename, sha256, file_size, contributor_name,
        status, github_owner, github_repo, github_branch, github_path, download_url,
        offline_only_confirmed, uploader_abuse_key, scan_status, scan_result_json,
        game_executable_sha256, game_executable_file_size, maintenance_policy,
        source_url, repository_url, table_path, original_source_url, source_status,
        maintenance_mode, original_author_name, current_maintainer_name, current_maintainer_abuse_key,
        release_url, release_tag, github_release_id, release_commit_sha, release_published_at,
        release_checked_at, release_asset_id, release_asset_name, release_asset_url, release_asset_digest)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'published', ?9, ?10, NULL, NULL, ?11,
               1, ?12, 'passed', ?26, ?13, ?14, ?15,
               ?16, ?17, NULL, ?16, 'available', ?18, ?8, ?8, ?12,
               ?16, ?3, ?19, ?20, ?21, ?22, ?23, ?5, ?24, ?25)`,
    ).bind(releaseId, gameId, verifiedRelease.tag, `github-release:${verifiedRelease.releaseUrl}`,
      verifiedRelease.asset.name, approvedReview.asset_sha256, verifiedRelease.asset.size,
      authorName, source.owner, source.repository, verifiedRelease.asset.downloadUrl, uploaderAbuseKey,
      fingerprint, Number(body.gameExecutableSize) || null,
      maintenanceMode === "community" ? "community" : "uploader", verifiedRelease.releaseUrl,
      source.repositoryUrl, maintenanceMode,
      verifiedRelease.releaseId, verifiedRelease.commitSha, verifiedRelease.publishedAt,
      verifiedRelease.checkedAt, verifiedRelease.asset.id, verifiedRelease.asset.downloadUrl,
      approvedReview.asset_sha256, JSON.stringify({ catalogueOnly: true, source: "github-release",
        reviewId: approvedReview.id, decision: "pass", confidence: approvedReview.confidence, versionSpecific: true })),
    env.MODX_DB.prepare(
      `INSERT INTO table_release_platform_executables
       (table_release_id, platform_id, executable_name, normalized_executable)
       VALUES (?1, 'windows', ?2, ?3)`,
    ).bind(releaseId, executableName, normalizeExecutable(executableName)),
    env.MODX_DB.prepare(
      "UPDATE submission_reviews SET listing_id=?1, consumed_at=CURRENT_TIMESTAMP WHERE id=?2 AND consumed_at IS NULL",
    ).bind(releaseId, approvedReview.id),
  ]);
  return json({ id: releaseId, gameId, gameExecutable: executableName, gameFingerprint: fingerprint,
    author: { name: authorName }, originalAuthor: { name: authorName },
    github: { repositoryUrl: source.repositoryUrl, releaseUrl: verifiedRelease.releaseUrl,
      owner: source.owner, repository: source.repository, tag: verifiedRelease.tag },
    version: verifiedRelease.tag, release: releaseResponse(verifiedRelease),
    source: { ...source, url: verifiedRelease.releaseUrl, releaseUrl: verifiedRelease.releaseUrl,
      tag: verifiedRelease.tag, version: verifiedRelease.tag }, originalSource: source,
    sourceStatus: "available", maintenanceMode,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, 201);
}

function parseGitHubSource(value) {
  if (!value || value.provider !== "github") throw new HttpError(400, "A GitHub Release URL is required.");
  let url;
  try { url = new URL(String(value.releaseUrl || value.url || "")); } catch { throw new HttpError(400, "The GitHub Release URL is invalid."); }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.port || url.search || url.hash) {
    throw new HttpError(400, "The release must be an https://github.com link.");
  }
  const parts = url.pathname.split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { throw new HttpError(400, "The GitHub Release URL contains invalid characters."); }
  });
  if (parts.length < 5 || parts[2] !== "releases" || parts[3] !== "tag") {
    throw new HttpError(400, "Use the full GitHub Release URL in /OWNER/REPOSITORY/releases/tag/VERSION format.");
  }
  const owner = cleanText(parts[0], 39), repository = cleanText(parts[1].replace(/\.git$/i, ""), 100);
  const tag = cleanText(parts.slice(4).join("/"), 200);
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner) || /--/.test(owner)
      || !repository || !/^[A-Za-z0-9._-]+$/.test(repository) || repository === "." || repository === ".."
      || !tag || /[\u0000-\u001f\u007f]/.test(tag)) throw new HttpError(400, "The GitHub Release URL is invalid.");
  const repositoryUrl = `https://github.com/${owner}/${repository}`;
  const encodedTag = tag.split("/").map(encodeURIComponent).join("/");
  const releaseUrl = `${repositoryUrl}/releases/tag/${encodedTag}`;
  return { provider: "github", url: releaseUrl, releaseUrl, repositoryUrl, owner, repository,
    tag, version: tag };
}

async function resolveCommunityRelease(request, env) {
  const body = await readJson(request);
  const source = parseGitHubSource(body?.source);
  const verified = await verifyGitHubRelease(source, env, body?.releaseAssetId, false);
  return json({ source, version: verified.tag, release: releaseResponse(verified),
    trainerAssets: verified.trainerAssets, assetSelectionRequired: !verified.asset });
}

async function refreshLatestRelease(id, env) {
  const current = await env.MODX_DB.prepare(
    `SELECT id, game_id AS gameId, github_owner AS owner, github_repo AS repository,
            repository_url AS repositoryUrl, release_tag AS releaseTag, release_asset_id AS assetId,
            release_asset_digest AS assetDigest,
            release_asset_name AS assetName, uploader_abuse_key AS uploaderAbuseKey,
            game_executable_sha256 AS gameFingerprint, game_executable_file_size AS gameExecutableSize,
            maintenance_mode AS maintenanceMode,
            (SELECT executable_name FROM table_release_platform_executables
             WHERE table_release_id=table_releases.id AND platform_id='windows' LIMIT 1) AS executableName
     FROM table_releases WHERE id=?1 AND status='published'`,
  ).bind(id).first();
  if (!current) throw new HttpError(404, "Table not found");
  const latest = await verifyLatestGitHubRelease(current.owner, current.repository, current.assetName, env);
  if (!latest.asset) {
    return json({ id, updateAvailable: current.releaseTag !== latest.tag, assetSelectionRequired: true,
      version: latest.tag, release: releaseResponse(latest), trainerAssets: latest.trainerAssets }, 409);
  }
  const latestDigest = latest.assetDigest || latest.asset.digest?.replace(/^sha256:/i, "") || null;
  if (current.releaseTag === latest.tag && current.assetId === latest.asset.id
      && (!latestDigest || current.assetDigest === latestDigest)) {
    await env.MODX_DB.prepare("UPDATE table_releases SET release_checked_at=?1 WHERE id=?2").bind(latest.checkedAt, id).run();
    return json({ id, updateAvailable: false, version: latest.tag, release: releaseResponse(latest) });
  }
  const existing = await env.MODX_DB.prepare(`SELECT * FROM submission_reviews
    WHERE listing_id=?1 AND review_type='release_update' AND release_id=?2 AND asset_id=?3
    ORDER BY created_at DESC LIMIT 1`).bind(id, latest.releaseId, latest.asset.id).first();
  if (existing) return json({ id, updateAvailable: true, verificationRequired: true,
    review: publicReviewRecord(existing), version: latest.tag, release: releaseResponse(latest) }, 202);
  const source = { provider: "github", owner: current.owner, repository: current.repository,
    repositoryUrl: current.repositoryUrl || `https://github.com/${current.owner}/${current.repository}`,
    releaseUrl: latest.releaseUrl, tag: latest.tag };
  const reviewId = await enqueueSubmissionReview(env, {
    listingId: id, reviewType: "release_update", uploaderAbuseKey: current.uploaderAbuseKey || `system:${id}`,
    gameId: current.gameId, executableName: current.executableName, fingerprint: current.gameFingerprint,
    gameExecutableSize: current.gameExecutableSize, maintenanceMode: current.maintenanceMode,
    source, verifiedRelease: latest,
  });
  return json({ id, updateAvailable: true, verificationRequired: true,
    review: await readSubmissionReview(env, reviewId), version: latest.tag, release: releaseResponse(latest) }, 202);
}

function releaseResponse(verified) {
  return { tag: verified.tag, releaseId: verified.releaseId, commitSha: verified.commitSha,
    publishedAt: verified.publishedAt, checkedAt: verified.checkedAt, asset: verified.asset || null };
}

async function verifyGitHubRelease(source, env, requestedAssetId, requireAsset) {
  await verifyPublicGitHubRepository(source.owner, source.repository, env);
  const release = await githubApiJson(
    `https://api.github.com/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repository)}/releases/tags/${encodeURIComponent(source.tag)}`, env,
  );
  return normalizeVerifiedRelease(source, release, requestedAssetId, null, requireAsset, env);
}

async function verifyLatestGitHubRelease(owner, repository, preferredAssetName, env) {
  await verifyPublicGitHubRepository(owner, repository, env);
  const source = { owner, repository, repositoryUrl: `https://github.com/${owner}/${repository}` };
  const release = await githubApiJson(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/releases/latest`, env,
  );
  source.tag = cleanText(release.tag_name, 200);
  source.releaseUrl = `${source.repositoryUrl}/releases/tag/${source.tag.split("/").map(encodeURIComponent).join("/")}`;
  return normalizeVerifiedRelease(source, release, null, preferredAssetName, false, env);
}

async function verifyPublicGitHubRepository(owner, repository, env) {
  const metadata = await githubApiJson(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`, env,
  );
  if (metadata.private || metadata.visibility && metadata.visibility !== "public") {
    throw new HttpError(400, "The GitHub repository must be public.");
  }
}

async function normalizeVerifiedRelease(source, release, requestedAssetId, preferredAssetName, requireAsset, env) {
  if (!release || release.draft || !release.published_at || cleanText(release.tag_name, 200) !== source.tag) {
    throw new HttpError(400, "The URL must point to a published GitHub Release.");
  }
  const trainerAssets = (Array.isArray(release.assets) ? release.assets : [])
    .filter((asset) => asset?.state === "uploaded" && String(asset.name || "").toLowerCase().endsWith(".modxtrainer"))
    .map((asset) => ({ id: String(asset.id), name: cleanText(asset.name, 180),
      downloadUrl: String(asset.browser_download_url || ""), size: Number(asset.size) || 0,
      digest: cleanText(asset.digest, 160) || null }));
  const asset = selectTrainerAsset(trainerAssets, requestedAssetId, preferredAssetName);
  if (requestedAssetId && !asset) throw new HttpError(400, "Select a valid .modxtrainer asset from this GitHub Release.");
  if (!trainerAssets.length) throw new HttpError(400, "The GitHub Release must contain a finished .modxtrainer build.");
  if (requireAsset && !asset) throw new HttpError(400, "This release contains multiple .modxtrainer assets. Select the intended finished trainer.");
  const commit = await githubApiJson(
    `https://api.github.com/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repository)}/commits/${encodeURIComponent(source.tag)}`, env,
  );
  const commitSha = cleanText(commit.sha, 64).toLowerCase();
  if (!/^[a-f0-9]{40,64}$/.test(commitSha)) throw new HttpError(502, "GitHub did not return the Release commit.");
  const releaseUrl = `${source.repositoryUrl}/releases/tag/${source.tag.split("/").map(encodeURIComponent).join("/")}`;
  return { releaseUrl, repositoryUrl: source.repositoryUrl, tag: source.tag,
    releaseId: String(release.id), commitSha,
    publishedAt: release.published_at, checkedAt: new Date().toISOString(), trainerAssets, asset,
    assetDigest: asset?.digest?.replace(/^sha256:/i, "") || null };
}

function selectTrainerAsset(trainerAssets, requestedAssetId, preferredAssetName) {
  let asset = requestedAssetId ? trainerAssets.find((item) => item.id === String(requestedAssetId)) : null;
  if (!asset && preferredAssetName) {
    const normalizedPreferredName = String(preferredAssetName).toLowerCase();
    asset = trainerAssets.find((item) => item.name.toLowerCase() === normalizedPreferredName) || null;
  }
  if (!asset && trainerAssets.length === 1) asset = trainerAssets[0];
  return asset || null;
}

async function githubApiJson(url, env) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "ModX-Catalogue",
    "X-GitHub-Api-Version": "2026-03-10" };
  if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (response.status === 404) throw new HttpError(400, "The public GitHub repository or Release could not be found.");
  if (!response.ok) throw new HttpError(502, "GitHub could not verify this Release. Try again later.");
  return await response.json();
}

async function ensureCommunityGame(env, title, executableName) {
  const normalizedTitle = normalize(title);
  const normalizedExecutable = normalizeExecutable(executableName);
  let game = await env.MODX_DB.prepare(
    `SELECT g.id
     FROM games g
     JOIN game_executables ge ON ge.game_id = g.id
     WHERE ge.normalized_executable = ?1
     ORDER BY g.created_at
     LIMIT 1`,
  ).bind(normalizedExecutable).first();
  if (game?.id) return game.id;

  game = await env.MODX_DB.prepare(
    "SELECT id FROM games WHERE normalized_title = ?1 ORDER BY created_at LIMIT 1",
  ).bind(normalizedTitle).first();
  const gameId = game?.id || crypto.randomUUID();
  const statements = [];
  if (!game) {
    statements.push(env.MODX_DB.prepare(
      `INSERT INTO games (id, title, normalized_title, steamgriddb_id, artwork_url)
       VALUES (?1, ?2, ?3, NULL, NULL)`,
    ).bind(gameId, title, normalizedTitle));
  } else {
    statements.push(env.MODX_DB.prepare(
      "UPDATE games SET title = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2",
    ).bind(title, gameId));
  }
  statements.push(env.MODX_DB.prepare(
    `INSERT OR IGNORE INTO game_executables
     (id, game_id, executable_name, normalized_executable) VALUES (?1, ?2, ?3, ?4)`,
  ).bind(crypto.randomUUID(), gameId, executableName, normalizedExecutable));
  await env.MODX_DB.batch(statements);
  return gameId;
}

async function uploadTableForm(form, env, status) {
  const gameId = cleanText(form.get("gameId"), 80);
  const requestedVersion = cleanText(form.get("version"), 60);
  const notes = cleanText(form.get("notes"), 2000);
  const contributorName = cleanText(form.get("contributorName"), 100);
  const offlineOnlyConfirmed = String(form.get("offlineOnlyConfirmed")).toLowerCase() === "true";
  const uploaderAbuseKey = cleanAbuseKey(form.get("uploaderAbuseKey"));
  const file = form.get("file");
  if (!gameId) throw new HttpError(400, "gameId is required");
  if (!(file instanceof File)) throw new HttpError(400, "A .CT file is required");
  if (!file.name.toLowerCase().endsWith(".ct")) throw new HttpError(400, "Only .CT files are accepted");
  if (!file.size) throw new HttpError(400, "The selected .CT file is empty");
  if (!offlineOnlyConfirmed) throw new HttpError(400, "Confirm that this table is for offline or single-player use only.");

  const platformMetadata = parsePlatformMetadata(form);
  const serviceMetadata = parseServiceMetadata(form, false);
  const executableMetadata = parseGameExecutableMetadata(form, false);
  const updatePolicy = parseUpdatePolicy(form, serviceMetadata.scope, false);
  const communityReadme = await readCommunityReadme(form, updatePolicy.maintenancePolicy);
  const executableIds = parseIdList(form.get("executableIds"));
  const game = await env.MODX_DB.prepare("SELECT id FROM games WHERE id = ?1").bind(gameId).first();
  if (!game) throw new HttpError(404, "Game not found");
  const blockedGame = await env.MODX_DB.prepare(
    "SELECT reason FROM blocked_games WHERE game_id = ?1",
  ).bind(gameId).first();
  if (blockedGame) throw new HttpError(403, "Community tables are blocked for this game.");

  if (executableIds.length) {
    const placeholders = executableIds.map((_, index) => `?${index + 2}`).join(",");
    const matching = await env.MODX_DB.prepare(
      `SELECT id FROM game_executables WHERE game_id = ?1 AND id IN (${placeholders})`,
    ).bind(gameId, ...executableIds).all();
    if (matching.results.length !== executableIds.length) throw new HttpError(400, "An executable does not belong to this game");
  }

  const releaseCount = await env.MODX_DB.prepare("SELECT COUNT(*) AS count FROM table_releases WHERE game_id = ?1").bind(gameId).first();
  const version = requestedVersion || `Revision ${Number(releaseCount?.count || 0) + 1}`;

  const bytes = await file.arrayBuffer();
  const scanResult = validateCheatTable(bytes);
  const sha256 = toHex(await crypto.subtle.digest("SHA-256", bytes));
  const releaseId = crypto.randomUUID();
  const githubPath = `tables/${gameId}/${releaseId}.ct`;
  const githubFile = await createGitHubFile(env, {
    path: githubPath,
    bytes,
    message: `Add ModX table for ${gameId} (${version})`,
  });
  const communityReadmePath = communityReadme ? `tables/${gameId}/${releaseId}/README.md` : null;
  let communityReadmeFile = null;
  if (communityReadme) {
    try {
      communityReadmeFile = await createGitHubFile(env, {
        path: communityReadmePath,
        bytes: communityReadme.bytes,
        message: `Add community README for ${gameId} (${version})`,
      });
    } catch (error) {
      await deleteGitHubFile(env, githubPath, githubFile.sha, `Rollback failed ModX upload ${releaseId}`);
      throw error;
    }
  }

  try {
    await env.MODX_DB.batch([
      env.MODX_DB.prepare(
         `INSERT INTO table_releases
         (id, game_id, version, object_key, github_owner, github_repo, github_branch, github_path,
          github_blob_sha, download_url, original_filename, sha256, file_size, notes,
           contributor_name, status, offline_only_confirmed, uploader_abuse_key,
           service_scope, game_executable_sha256, game_executable_file_size,
           future_service_support, maintenance_policy,
           community_readme_path, community_readme_sha, community_readme_download_url,
           scan_status, scan_result_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, 'passed', ?27)`,
      ).bind(
        releaseId, gameId, version, githubPath, env.GITHUB_OWNER, env.GITHUB_REPO,
        env.GITHUB_BRANCH || "main", githubPath, githubFile.sha,
        githubFile.downloadUrl, safeFilename(file.name), sha256, file.size,
         notes, contributorName, status, 1, uploaderAbuseKey,
         serviceMetadata.scope, executableMetadata?.sha256 || null, executableMetadata?.size || null,
         updatePolicy.futureServiceSupport ? 1 : 0, updatePolicy.maintenancePolicy,
         communityReadmePath, communityReadmeFile?.sha || null, communityReadmeFile?.downloadUrl || null,
         JSON.stringify(scanResult),
      ),
      ...executableIds.map((executableId) => env.MODX_DB.prepare(
        `INSERT INTO table_release_executables (table_release_id, game_executable_id) VALUES (?1, ?2)`,
      ).bind(releaseId, executableId)),
      ...platformMetadata.supportedPlatforms.map((platformId) => env.MODX_DB.prepare(
        `INSERT INTO table_release_platform_executables
         (table_release_id, platform_id, executable_name, normalized_executable)
         VALUES (?1, ?2, ?3, ?4)`,
      ).bind(
        releaseId,
        platformId,
        platformMetadata.executables[platformId],
        normalizeExecutable(platformMetadata.executables[platformId]),
      )),
      ...serviceMetadata.services.map((serviceName) => env.MODX_DB.prepare(
        `INSERT INTO table_release_services
         (table_release_id, service_name, normalized_service) VALUES (?1, ?2, ?3)`,
      ).bind(releaseId, serviceName, normalizeService(serviceName))),
      env.MODX_DB.prepare(
        `INSERT INTO audit_events (id, event_type, entity_id, metadata_json)
         VALUES (?1, 'table.uploaded', ?2, ?3)`,
      ).bind(crypto.randomUUID(), releaseId, JSON.stringify({
        gameId,
        sha256,
        supportedPlatforms: platformMetadata.supportedPlatforms,
        executables: platformMetadata.executables,
        serviceScope: serviceMetadata.scope,
        services: serviceMetadata.services,
        gameExecutableSha256: executableMetadata?.sha256 || null,
        gameExecutableFileSize: executableMetadata?.size || null,
        futureServiceSupport: updatePolicy.futureServiceSupport,
        maintenancePolicy: updatePolicy.maintenancePolicy,
        communityReadmePath,
      })),
    ]);
  } catch (error) {
    if (communityReadmeFile) await deleteGitHubFile(env, communityReadmePath, communityReadmeFile.sha, `Rollback failed ModX README ${releaseId}`);
    await deleteGitHubFile(env, githubPath, githubFile.sha, `Rollback failed ModX upload ${releaseId}`);
    throw error;
  }
  return json({
    id: releaseId,
    gameId,
    version,
    sha256,
    fileSize: file.size,
    status,
    supportedPlatforms: platformMetadata.supportedPlatforms,
    executables: platformMetadata.executables,
    serviceScope: serviceMetadata.scope,
    services: serviceMetadata.services,
    gameExecutableSha256: executableMetadata?.sha256 || null,
    gameExecutableFileSize: executableMetadata?.size || null,
    futureServiceSupport: updatePolicy.futureServiceSupport,
    maintenancePolicy: updatePolicy.maintenancePolicy,
    listedInCommunity: updatePolicy.maintenancePolicy === "community",
    communityReadmePath,
    communityReadmeDownloadUrl: communityReadmeFile?.downloadUrl || null,
    usePolicy: "Offline/single-player use only",
    scanStatus: "passed",
    githubPath,
  }, 201);
}

async function createGitHubFile(env, { path, bytes, message }) {
  requireGitHubConfiguration(env);
  const branch = env.GITHUB_BRANCH || "main";
  const response = await fetch(githubContentsUrl(env, path), {
    method: "PUT",
    headers: githubHeaders(env),
    body: JSON.stringify({ message, content: arrayBufferToBase64(bytes), branch }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("GitHub upload failed", { status: response.status, message: payload.message });
    throw new HttpError(502, "GitHub rejected the cheat table upload");
  }
  const sha = payload.content?.sha;
  const downloadUrl = payload.content?.download_url || rawGitHubUrl(env, path);
  if (!sha) throw new HttpError(502, "GitHub did not return the uploaded file details");
  return { sha, downloadUrl };
}

async function deleteGitHubFile(env, path, sha, message) {
  const response = await fetch(githubContentsUrl(env, path), {
    method: "DELETE",
    headers: githubHeaders(env),
    body: JSON.stringify({ message, sha, branch: env.GITHUB_BRANCH || "main" }),
  });
  if (!response.ok) console.error("GitHub rollback failed", { path, status: response.status });
}

async function removeGitHubFile(env, path, sha, message) {
  requireGitHubConfiguration(env);
  const response = await fetch(githubContentsUrl(env, path), {
    method: "DELETE",
    headers: githubHeaders(env),
    body: JSON.stringify({ message, sha, branch: env.GITHUB_BRANCH || "main" }),
  });
  if (response.status === 404) return;
  if (!response.ok) {
    console.error(JSON.stringify({ event: "modx.github.delete_failed", status: response.status, path }));
    throw new HttpError(502, "GitHub could not remove the table file");
  }
}

async function submitCatalogueContribution(request, env) {
  requireGitHubConfiguration(env);
  const body = await readJson(request);
  const category = body.category;
  const gameName = cleanContributionText(body.gameName, 160);
  const requestedGameId = String(body.gameId || "").trim().toLowerCase();
  const notes = cleanContributionText(body.notes, 2000);
  if (!["pc", "emulators", "official_pc_port", "unofficial_pc_port", "nxe", "ps5"].includes(category)) throw new HttpError(400, "Choose a supported ModX category.");
  if (!gameName) throw new HttpError(400, "Enter the game name.");
  const gameId = category === "emulators" ? requestedGameId : slugContributionGameId(gameName);
  if (category === "emulators" && !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(gameId)) throw new HttpError(400, "The emulator game ID is invalid.");

  const contributor = body.contributor && typeof body.contributor === "object" ? body.contributor : {};
  const login = typeof contributor.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(contributor.login) ? contributor.login : "unknown";
  const contribution = {
    schemaVersion: 1,
    category,
    gameId,
    gameName,
    submittedBy: { githubId: Number.isSafeInteger(contributor.id) ? contributor.id : null, githubLogin: login },
    submittedAt: new Date().toISOString(),
    reviewStatus: "pending",
    notes,
  };

  if (category === "pc" || category === "official_pc_port" || category === "unofficial_pc_port") {
    const services = contributionTextList(body.services, 100, 12);
    if (category !== "unofficial_pc_port" && !services.length) throw new HttpError(400, "Enter at least one supported PC gaming service.");
    contribution.services = services;
    if (category === "unofficial_pc_port") {
      const unofficialPortSource = cleanContributionText(body.unofficialPortSource, 240);
      if (!unofficialPortSource) throw new HttpError(400, "Enter the unofficial port project or source.");
      contribution.unofficialPortSource = unofficialPortSource;
    }
  } else if (category === "emulators") {
    const consolePlatformValues = Array.isArray(body.consolePlatforms) ? body.consolePlatforms : [body.consolePlatform];
    const consolePlatforms = contributionTextList(consolePlatformValues, 80, 12);
    const emulators = Array.isArray(body.emulators)
      ? [...new Set(body.emulators.map((item) => cleanContributionText(item, 80)).filter(Boolean))].slice(0, 8)
      : [];
    if (!consolePlatforms.length || !emulators.length) throw new HttpError(400, "Enter at least one console platform and emulator.");
    contribution.consolePlatforms = consolePlatforms;
    contribution.consolePlatform = consolePlatforms[0];
    contribution.emulators = emulators;
  } else if (category === "nxe") {
    const targets = contributionTextList(body.nxeTargets, 80, 12);
    const nxeEmulators = contributionTextList(body.nxeEmulators, 100, 12);
    if (!targets.length || !nxeEmulators.length) throw new HttpError(400, "Enter at least one Xbox platform and emulator for NXE.");
    contribution.targets = targets;
    contribution.nxeTargets = targets;
    contribution.nxeEmulators = nxeEmulators;
  } else {
    const ps5ContentType = body.ps5ContentType;
    const ps5GameVersion = cleanContributionText(body.ps5GameVersion, 100);
    if (!["cheats", "mods", "cheats_and_mods"].includes(ps5ContentType)) throw new HttpError(400, "Choose PS5 cheats, mods, or both.");
    if (!ps5GameVersion) throw new HttpError(400, "Enter the supported PS5 game version or build.");
    contribution.ps5ContentType = ps5ContentType;
    contribution.ps5GameVersion = ps5GameVersion;
  }

  const base = env.GITHUB_BRANCH || "main";
  const uuid = crypto.randomUUID();
  const branch = `web-contribution/${category}/${uuid}`;
  const filePath = `submissions/${category}/${gameId}-${uuid}.json`;
  const apiRoot = `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}`;
  const baseRefResponse = await fetch(`${apiRoot}/git/ref/heads/${encodeURIComponent(base)}`, { headers: githubHeaders(env) });
  const baseRef = await baseRefResponse.json().catch(() => ({}));
  if (!baseRefResponse.ok || !baseRef.object?.sha) throw new HttpError(502, "GitHub could not read the ModX base branch.");

  const refResponse = await fetch(`${apiRoot}/git/refs`, {
    method: "POST", headers: githubHeaders(env),
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseRef.object.sha }),
  });
  if (!refResponse.ok) {
    const error = await refResponse.json().catch(() => ({}));
    console.error("GitHub contribution branch creation failed", { status: refResponse.status, message: error.message });
    throw new HttpError(502, "GitHub could not create a review branch.");
  }

  const contentsResponse = await fetch(`${apiRoot}/contents/${filePath.split("/").map(encodeURIComponent).join("/")}`, {
    method: "PUT", headers: githubHeaders(env),
    body: JSON.stringify({
      message: `Add ${category} game contribution: ${gameName}`,
      content: arrayBufferToBase64(new TextEncoder().encode(`${JSON.stringify(contribution, null, 2)}\n`)),
      branch,
    }),
  });
  if (!contentsResponse.ok) {
    const error = await contentsResponse.json().catch(() => ({}));
    await deleteGitHubBranch(apiRoot, branch, env);
    console.error("GitHub contribution file creation failed", { status: contentsResponse.status, message: error.message });
    throw new HttpError(502, "GitHub could not save the contribution file.");
  }

  const pullResponse = await fetch(`${apiRoot}/pulls`, {
    method: "POST", headers: githubHeaders(env),
    body: JSON.stringify({
      title: `Add ${category} game entry: ${gameName}`,
      head: branch,
      base,
      body: [
        `## ModX ${category} catalogue contribution`,
        "",
        `- **Game:** ${gameName}`,
        `- **Game ID:** \`${gameId}\``,
        `- **Contributor:** @${login}`,
        "",
        "This submission is metadata for review. It does not publish a cheat or modify the live catalogue automatically.",
        "",
        `Submitted from Vortex Prime. File: \`${filePath}\``,
      ].join("\n"),
    }),
  });
  const pull = await pullResponse.json().catch(() => ({}));
  if (!pullResponse.ok || !pull.html_url) {
    await deleteGitHubBranch(apiRoot, branch, env);
    console.error("GitHub contribution pull request failed", { status: pullResponse.status, message: pull.message });
    throw new HttpError(502, "GitHub could not open the contribution pull request.");
  }
  return json({ pullRequestUrl: pull.html_url, pullRequestNumber: pull.number, branch, filePath }, 201);
}

async function deleteGitHubBranch(apiRoot, branch, env) {
  const response = await fetch(`${apiRoot}/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`, {
    method: "DELETE", headers: githubHeaders(env),
  });
  if (!response.ok && response.status !== 404) console.error("GitHub contribution branch cleanup failed", { status: response.status });
}

function cleanContributionText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function slugContributionGameId(value) {
  const slug = value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .slice(0, 80).replace(/[^a-z0-9]+$/g, "");
  return slug || "game";
}

function contributionTextList(value, maxLength, limit) {
  if (!Array.isArray(value)) return [];
  const items = value.map((item) => cleanContributionText(item, maxLength)).filter(Boolean);
  return [...new Map(items.map((item) => [item.toLocaleLowerCase(), item])).values()].slice(0, limit);
}

function requireGitHubConfiguration(env) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_OWNER || !env.GITHUB_REPO) {
    throw new HttpError(503, "GitHub table storage is not configured");
  }
}

function githubContentsUrl(env, path) {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  return `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/contents/${encodedPath}`;
}

function rawGitHubUrl(env, path) {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/${encodeURIComponent(env.GITHUB_BRANCH || "main")}/${encodedPath}`;
}

function githubHeaders(env) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ModX-Community-Tables",
    "Content-Type": "application/json",
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function reportCommunityTable(request, id, env) {
  const body = await readJson(request);
  const reporterAbuseKey = cleanAbuseKey(body.reporterAbuseKey);
  if (!reporterAbuseKey) throw new HttpError(400, "Reporter abuse protection is missing.");
  const reasons = new Set([
    "online_or_multiplayer_cheating",
    "malware_or_unsafe_code",
    "stolen_or_misleading",
    "other",
  ]);
  if (!reasons.has(body.reason)) throw new HttpError(400, "Select a valid report reason.");
  const table = await env.MODX_DB.prepare(
    `SELECT tr.id FROM table_releases tr
     WHERE tr.id = ?1 AND tr.status = 'published'
       AND tr.maintenance_policy = 'community'
       AND NOT EXISTS (SELECT 1 FROM blocked_games bg WHERE bg.game_id = tr.game_id)`,
  ).bind(id).first();
  if (!table) throw new HttpError(404, "Table not found");

  const reportId = crypto.randomUUID();
  const result = await env.MODX_DB.prepare(
    `INSERT OR IGNORE INTO table_reports
     (id, table_release_id, reporter_abuse_key, reason, details)
     VALUES (?1, ?2, ?3, ?4, ?5)`,
  ).bind(reportId, id, reporterAbuseKey, body.reason, cleanText(body.details, 1000)).run();
  if (result.meta.changes) {
    await env.MODX_DB.prepare(
      `INSERT INTO audit_events (id, event_type, entity_id, metadata_json)
       VALUES (?1, 'table.reported', ?2, ?3)`,
    ).bind(crypto.randomUUID(), id, JSON.stringify({ reason: body.reason })).run();
  }
  return json({ ok: true, reportId: result.meta.changes ? reportId : null }, 201);
}

async function takeDownTable(request, id, env) {
  const body = await readJson(request);
  const reason = cleanText(body.reason, 500);
  if (!reason) throw new HttpError(400, "A takedown reason is required.");
  const table = await env.MODX_DB.prepare(
    `SELECT id, github_path AS githubPath, github_blob_sha AS githubBlobSha,
            community_readme_path AS communityReadmePath, community_readme_sha AS communityReadmeSha, status
     FROM table_releases WHERE id = ?1`,
  ).bind(id).first();
  if (!table) throw new HttpError(404, "Table not found");
  if (table.githubPath && table.githubBlobSha) {
    await removeGitHubFile(env, table.githubPath, table.githubBlobSha, `Take down ModX table ${id}`);
  }
  if (table.communityReadmePath && table.communityReadmeSha) {
    await removeGitHubFile(env, table.communityReadmePath, table.communityReadmeSha, `Take down ModX README ${id}`);
  }
  await env.MODX_DB.batch([
    env.MODX_DB.prepare(
      `UPDATE table_releases
       SET status = 'taken_down', download_url = NULL, community_readme_download_url = NULL, takedown_reason = ?1,
           taken_down_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?2`,
    ).bind(reason, id),
    env.MODX_DB.prepare(
      `INSERT INTO audit_events (id, event_type, entity_id, metadata_json)
       VALUES (?1, 'table.taken_down', ?2, ?3)`,
    ).bind(crypto.randomUUID(), id, JSON.stringify({ reason })),
  ]);
  return json({ id, status: "taken_down", action: "Take down immediately" });
}

async function blockGame(request, gameId, env) {
  const body = await readJson(request);
  const reason = cleanText(body.reason, 500);
  if (!reason) throw new HttpError(400, "A block reason is required.");
  const game = await env.MODX_DB.prepare("SELECT id, title FROM games WHERE id = ?1").bind(gameId).first();
  if (!game) throw new HttpError(404, "Game not found");

  await env.MODX_DB.prepare(
    `INSERT INTO blocked_games (game_id, reason) VALUES (?1, ?2)
     ON CONFLICT(game_id) DO UPDATE SET reason = excluded.reason, updated_at = CURRENT_TIMESTAMP`,
  ).bind(gameId, reason).run();

  const { results } = await env.MODX_DB.prepare(
    `SELECT id, github_path AS githubPath, github_blob_sha AS githubBlobSha,
            community_readme_path AS communityReadmePath, community_readme_sha AS communityReadmeSha
     FROM table_releases WHERE game_id = ?1 AND status = 'published'`,
  ).bind(gameId).all();
  const deletionFailures = [];
  for (const table of results) {
    if (!table.githubPath || !table.githubBlobSha) continue;
    try {
      await removeGitHubFile(env, table.githubPath, table.githubBlobSha, `Block ModX tables for ${game.title}`);
      if (table.communityReadmePath && table.communityReadmeSha) {
        await removeGitHubFile(env, table.communityReadmePath, table.communityReadmeSha, `Block ModX README for ${game.title}`);
      }
    } catch (error) {
      deletionFailures.push(table.id);
      console.error(JSON.stringify({ event: "modx.game_block.github_delete_failed", gameId, tableId: table.id }));
    }
  }
  await env.MODX_DB.batch([
    env.MODX_DB.prepare(
      `UPDATE table_releases
       SET status = 'taken_down', download_url = NULL, community_readme_download_url = NULL, takedown_reason = ?1,
           taken_down_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE game_id = ?2 AND status = 'published'`,
    ).bind(`Game blocked: ${reason}`, gameId),
    env.MODX_DB.prepare(
      `INSERT INTO audit_events (id, event_type, entity_id, metadata_json)
       VALUES (?1, 'game.blocked', ?2, ?3)`,
    ).bind(crypto.randomUUID(), gameId, JSON.stringify({ reason, hiddenTableCount: results.length })),
  ]);
  return json({ gameId, blocked: true, hiddenTableCount: results.length, deletionFailures });
}

async function unblockGame(gameId, env) {
  const result = await env.MODX_DB.prepare("DELETE FROM blocked_games WHERE game_id = ?1").bind(gameId).run();
  if (!result.meta.changes) throw new HttpError(404, "Blocked game not found");
  return json({ gameId, blocked: false });
}

async function updateGameEligibility(request, gameId, env) {
  const body = await readJson(request);
  const allowed = new Set(["eligible", "online_only", "server_sided", "unsuitable", "review"]);
  const status = String(body.status || "").trim().toLowerCase();
  if (!allowed.has(status)) throw new HttpError(400, "Choose a valid game eligibility state.");
  const game = await env.MODX_DB.prepare("SELECT id FROM games WHERE id=?1").bind(gameId).first();
  if (!game) throw new HttpError(404, "Game not found");
  const reason = cleanText(body.reason, 500) || null;
  const reviewedBy = cleanText(body.reviewedBy, 100) || "admin";
  await env.MODX_DB.prepare(`INSERT INTO game_eligibility (game_id, status, reason, reviewed_by)
    VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(game_id) DO UPDATE SET status=excluded.status, reason=excluded.reason,
      reviewed_by=excluded.reviewed_by, updated_at=CURRENT_TIMESTAMP`)
    .bind(gameId, status, reason, reviewedBy).run();
  return json({ gameId, status, reason });
}

async function blockUploader(request, uploaderAbuseKey, env) {
  const body = await readJson(request);
  const reason = cleanText(body.reason, 500);
  if (!reason) throw new HttpError(400, "A block reason is required.");
  await env.MODX_DB.prepare(
    `INSERT INTO abuse_blocks (uploader_abuse_key, reason) VALUES (?1, ?2)
     ON CONFLICT(uploader_abuse_key) DO UPDATE SET reason = excluded.reason`,
  ).bind(uploaderAbuseKey, reason).run();
  return json({ blocked: true });
}

function requireAdmin(request, env) {
  if (!env.MODX_ADMIN_TOKEN) throw new HttpError(503, "Administration is not configured");
  const supplied = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!constantTimeEqual(supplied, env.MODX_ADMIN_TOKEN)) throw new HttpError(401, "Unauthorized");
}

function requireBridge(request, env) {
  if (!env.MODX_BRIDGE_TOKEN) throw new HttpError(503, "Website upload bridge is not configured");
  const supplied = request.headers.get("X-ModX-Bridge") || "";
  if (!constantTimeEqual(supplied, env.MODX_BRIDGE_TOKEN)) throw new HttpError(401, "Unauthorized");
}

function constantTimeEqual(left, right) {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) mismatch |= (a[i % (a.length || 1)] || 0) ^ (b[i % (b.length || 1)] || 0);
  return mismatch === 0;
}

function withCors(response, origin) {
  const headers = new Headers(response.headers);
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  }
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function readJson(request) {
  if (!request.headers.get("Content-Type")?.includes("application/json")) throw new HttpError(415, "JSON is required");
  try { return await request.json(); } catch { throw new HttpError(400, "Invalid JSON"); }
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function normalize(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function titleFromExecutable(name) {
  return name
    .replace(/\.exe$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function normalizeService(value) {
  return normalize(value);
}

function parseServiceMetadata(form, required) {
  const rawScope = String(form.get("serviceScope") || "").trim().toLowerCase();
  const rawServices = String(form.get("services") || "").trim();
  if (!required && !rawScope && !rawServices) return { scope: "single", services: [], platforms: [] };
  if (rawScope !== "single" && rawScope !== "multiple") {
    throw new HttpError(400, "Choose whether the table supports one service or multiple services");
  }
  let services;
  try {
    services = JSON.parse(rawServices);
  } catch {
    throw new HttpError(400, "Service compatibility information is invalid");
  }
  if (!Array.isArray(services) || services.length < 1 || services.length > 12) {
    throw new HttpError(400, "Enter the supported game service or services");
  }
  const unique = new Map();
  const platforms = new Set();
  for (const value of services) {
    const name = cleanText(value, 80).replace(/\s+/g, " ");
    const platformMatch = /^(win|linux)\s*\/\s*(.+)$/i.exec(name);
    const normalized = normalizeService(name);
    if (!name || !normalized || /[\u0000-\u001f]/.test(name)) throw new HttpError(400, "Each supported service must have a valid name");
    if (!platformMatch || !platformMatch[2].trim()) {
      throw new HttpError(400, "Use WIN/Service or Linux/Service for every supported service");
    }
    platforms.add(platformMatch[1].toLowerCase() === "win" ? "windows" : "linux");
    unique.set(normalized, name);
  }
  const names = [...unique.values()];
  if (rawScope === "single" && names.length !== 1) throw new HttpError(400, "Enter exactly one supported service");
  if (rawScope === "multiple" && names.length < 2) throw new HttpError(400, "Enter at least two supported services");
  return { scope: rawScope, services: names, platforms: [...platforms] };
}

function parseGameExecutableMetadata(form, required) {
  const name = safeExecutableIdentifier(form.get("gameExecutableName"));
  const rawSize = String(form.get("gameExecutableSize") || "").trim();
  const sha256 = String(form.get("gameExecutableSha256") || "").trim().toLowerCase();
  if (!required && !name && !rawSize && !sha256) return null;
  const size = Number(rawSize);
  if (!name || !name.toLowerCase().endsWith(".exe")) throw new HttpError(400, "Choose a valid Windows game .exe file");
  if (!Number.isSafeInteger(size) || size <= 0) throw new HttpError(400, "The game executable size is invalid");
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new HttpError(400, "The game executable verification data is invalid");
  return { name, size, sha256 };
}

function parseUpdatePolicy(form, serviceScope, required) {
  const futureValue = String(form.get("futureServiceSupport") || "").trim().toLowerCase();
  const maintenancePolicy = String(form.get("maintenancePolicy") || "").trim().toLowerCase();
  if (!required && !futureValue && !maintenancePolicy) {
    return { futureServiceSupport: false, maintenancePolicy: "uploader" };
  }
  if (futureValue !== "true" && futureValue !== "false") {
    throw new HttpError(400, "Choose whether support for more services is planned");
  }
  if (maintenancePolicy !== "uploader" && maintenancePolicy !== "community") {
    throw new HttpError(400, "Choose how future table updates should be handled");
  }
  return {
    futureServiceSupport: serviceScope === "single" && futureValue === "true",
    maintenancePolicy,
  };
}

const COMMUNITY_README_FIELDS = ["Game Name", "Author", "Version", "Game.exe", "Platform service/Cross-platform", "Credits"];

function missingCommunityReadmeFields(text) {
  const lines = String(text || "").replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n");
  const headings = COMMUNITY_README_FIELDS.map((label) => ({
    label,
    index: lines.findIndex((line) => {
      const value = line.trim().toLowerCase();
      const target = label.toLowerCase();
      return value === target || value.startsWith(`${target}:`);
    }),
  }));
  return headings.filter((heading, position) => {
    if (heading.index < 0) return true;
    const sameLine = lines[heading.index].trim().slice(heading.label.length).replace(/^:\s*/, "").trim();
    if (sameLine) return false;
    const later = headings.slice(position + 1).map((item) => item.index).filter((index) => index > heading.index);
    const end = later.length ? Math.min(...later) : lines.length;
    return !lines.slice(heading.index + 1, end).map((line) => line.trim()).filter((line) => line && !line.startsWith(">")).join(" ");
  }).map((heading) => heading.label);
}

async function readCommunityReadme(form, maintenancePolicy) {
  if (maintenancePolicy !== "community") return null;
  const readme = form.get("readme");
  if (!(readme instanceof File) || readme.name.toLowerCase() !== "readme.md") {
    throw new HttpError(400, "Upload the completed README.md before publishing a community-maintained table.");
  }
  if (!readme.size || readme.size > 512 * 1024) {
    throw new HttpError(400, "README.md must contain your completed details and be smaller than 512 KB.");
  }
  const bytes = await readme.arrayBuffer();
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const missing = missingCommunityReadmeFields(text);
  if (missing.length) throw new HttpError(400, `Complete these README sections: ${missing.join(", ")}.`);
  return { bytes };
}

function parsePlatformMetadata(form) {
  let supportedPlatforms;
  let executables;
  try {
    supportedPlatforms = JSON.parse(String(form.get("supportedPlatforms") || ""));
    executables = JSON.parse(String(form.get("executables") || ""));
  } catch {
    throw new HttpError(400, "Platform compatibility metadata is invalid");
  }
  if (!Array.isArray(supportedPlatforms) || !supportedPlatforms.length || supportedPlatforms.length > PLATFORM_DEFINITIONS.length) {
    throw new HttpError(400, "Choose at least one supported platform");
  }
  const platforms = [...new Set(supportedPlatforms)];
  if (platforms.length !== supportedPlatforms.length || platforms.some((platform) => typeof platform !== "string" || !PLATFORM_IDS.has(platform))) {
    throw new HttpError(400, "A selected platform is invalid");
  }
  if (!executables || typeof executables !== "object" || Array.isArray(executables)) {
    throw new HttpError(400, "Game executable metadata is invalid");
  }
  if (Object.keys(executables).some((platform) => !PLATFORM_IDS.has(platform) || !platforms.includes(platform))) {
    throw new HttpError(400, "Executable metadata contains an unselected platform");
  }
  const sanitizedExecutables = {};
  for (const platform of platforms) {
    const filename = safeExecutableIdentifier(executables[platform]);
    if (!filename) throw new HttpError(400, `The ${platform} game-file identifier is invalid`);
    if (platform === "windows" && !filename.toLowerCase().endsWith(".exe")) {
      throw new HttpError(400, "Select a Windows .exe game file");
    }
    sanitizedExecutables[platform] = filename;
  }
  return { supportedPlatforms: platforms, executables: sanitizedExecutables };
}

function safeExecutableIdentifier(value) {
  if (typeof value !== "string") return "";
  const filename = value.trim();
  if (!filename || filename.length > 260 || filename === "." || filename === "..") return "";
  if (/[\\/\u0000-\u001f]/.test(filename)) return "";
  return filename;
}

function normalizeExecutable(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^.*[\\/]/, "").toLowerCase();
}

function uniqueExecutables(value) {
  if (!Array.isArray(value)) return [];
  const byNormalizedName = new Map();
  for (const item of value) {
    const name = cleanText(item, 260).replace(/^.*[\\/]/, "");
    const normalized = normalizeExecutable(name);
    if (normalized.endsWith(".exe")) byNormalizedName.set(normalized, name);
  }
  return [...byNormalizedName.values()];
}

function parseIdList(value) {
  if (typeof value !== "string") return [];
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))].slice(0, 20);
}

function validArtworkUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") throw new Error();
    return url.toString().slice(0, 1000);
  } catch { throw new HttpError(400, "artworkUrl must be a valid HTTPS URL"); }
}

function safeFilename(value) {
  return String(value || "table.ct").replace(/[\r\n"\\/]/g, "_").slice(0, 180);
}

function cleanAbuseKey(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(normalized) ? normalized : "";
}

function validateCheatTable(buffer) {
  const bytes = new Uint8Array(buffer);
  const sample = bytes.subarray(0, Math.min(bytes.length, 512 * 1024));
  if (sample.includes(0)) throw new HttpError(400, "The .CT file is not valid text/XML.");
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/^\uFEFF/, "");
  if (!/<CheatTable(?:\s|>)/i.test(text) || !/<\/CheatTable\s*>/i.test(text)) {
    throw new HttpError(400, "The file is not a valid cheat table.");
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new HttpError(400, "External XML declarations are not allowed in community tables.");
  }
  const blockedPrimitives = [
    /\bos\.execute\s*\(/i,
    /\bio\.popen\s*\(/i,
    /\bshellExecute(?:Ex)?\s*\(/i,
    /\bcreateProcess\s*\(/i,
    /\bgetInternet\s*\(/i,
  ];
  if (blockedPrimitives.some((pattern) => pattern.test(text))) {
    throw new HttpError(400, "The table contains a blocked system or network execution primitive.");
  }
  return {
    schema: "cheat-engine-ct",
    xmlEnvelope: "passed",
    externalEntities: "none",
    blockedPrimitives: "none",
    containsLua: /<LuaScript>|<LuaScriptEntry>/i.test(text),
    containsAutoAssembler: /<AssemblerScript>/i.test(text),
  };
}

function mapGame(row) {
  return { ...row, executables: row.executables ? row.executables.split("|") : [] };
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export { parseGitHubSource, selectTrainerAsset, verifyGitHubRelease };
