import { candidateId, createCandidateStore, groupCandidates } from './candidates';
import type { StreamKeyFn } from './candidates';
import type { CandidateStore } from './candidates';
import type {
  DetectResponse,
  FrameSnapshot,
  CancelResponse,
  DiagnosticsResponse,
  DownloadResponse,
  JobResponse,
  NetworkRevisionResponse,
  ResolveHlsResponse,
  Provider,
  VideoCandidate,
} from './contracts';
import { redactUrls } from './diagnostics';
import type { Diagnostics } from './diagnostics';
import { toFilename } from './filename';
import { HlsParseError, parseHlsPlaylist } from './hls';
import type { HlsAudioTrack, HlsInfo } from './hls';
import {
  chooseAudio,
  createJobManager,
  deriveMediaResources,
  parseMediaSegments,
} from './hls-download';
import type { EncryptionPlan, JobManager, JobPlan, MediaSegments } from './hls-download';
import { computeBlockedOrigins, originOf } from './frames';
import { validateMessage } from './messages';
import {
  NetworkStoreWriteError,
  attributeTabs,
  classifyMedia,
  isManifestSegment,
  mergeCandidates,
} from './network';
import type { NetworkResponse, NetworkStore } from './network';
import { createContextScope, hostOf, initiatorOriginOf, statusOf } from './request-context';
import type { ContextScope } from './request-context';
import type {
  DownloadPort,
  JobStoragePort,
  OffscreenPort,
  KeyPolicyPort,
  PermissionsPort,
  PlaylistFetcherPort,
  RequestContextLease,
  RequestContextPort,
  ScriptingPort,
  TabsPort,
} from './ports';

export type ServiceResponse =
  | DetectResponse
  | DownloadResponse
  | DiagnosticsResponse
  | ResolveHlsResponse
  | JobResponse
  | CancelResponse
  | NetworkRevisionResponse;

export interface ServiceDeps {
  extensionId: string;
  /** Ordem do registro: providers específicos antes de `generic`. */
  providers: readonly Provider[];
  scripting: ScriptingPort;
  downloads: DownloadPort;
  tabs: TabsPort;
  permissions: PermissionsPort;
  diagnostics: Diagnostics;
  store?: CandidateStore;
  /** Repositório de candidatos vistos na rede (SPEC-0010); sem ele, só o DOM conta. */
  network?: NetworkStore;
  /** Busca de playlists HLS (SPEC-0011). */
  playlists?: PlaylistFetcherPort;
  /** Jobs de download HLS (SPEC-0012): estado em `storage.session` e documento offscreen. */
  jobStore?: JobStoragePort;
  offscreen?: OffscreenPort;
  /** Contexto de requisição da página (SPEC-0016); ausente (flavor public) = sem repetição com contexto. */
  requestContext?: RequestContextPort;
  /** Política de chave AES-128 (SPEC-0017); ausente no flavor public. */
  keyPolicy?: KeyPolicyPort;
  /** Chave de stream de site para o agrupamento de cartões (SPEC-0027); ausente no flavor public. */
  streamKey?: StreamKeyFn;
}

export interface Service {
  handle(message: unknown, sender: { id?: string }): Promise<ServiceResponse>;
  /** `tabs.onRemoved`: descarta o estado da aba. */
  onTabRemoved(tabId: number): void;
  /**
   * `webRequest.onResponseStarted`: classifica e, se aceita, grava na lista da aba (SPEC-0010).
   * SPEC-0024 (D8): uma resposta sem aba (`tabId = -1`) é atribuída pelo `initiator` (`attributeTabs`) às
   * abas de `openTabs` ou, sem ele, às de `TabsPort.openTabs`. D10: aba, título e lista só são lidos depois
   * da classificação. Resolve com as abas cuja lista ganhou o candidato.
   */
  onNetworkResponse(
    response: NetworkResponse,
    openTabs?: readonly { id: number; url?: string }[],
  ): Promise<number[]>;
  /** Navegação do frame principal: descarta a lista de rede da aba (a revisão cresce). */
  clearNetwork(tabId: number): Promise<void>;
  /** Aba fechada: descarta a lista de rede e a revisão da aba (SPEC-0024). */
  forgetNetwork(tabId: number): Promise<void>;
  /**
   * SPEC-0025: número de cartões que o popup mostraria para a aba: rede + último DOM, combinados e
   * agrupados como no detect (`mergeCandidates` -> `hideRedundantCandidates` -> `groupCandidates`).
   */
  cardCount(tabId: number): Promise<number>;
  /** Mensagem `{target:'background'}` do offscreen (SPEC-0012); `false` quando ignorada. */
  onOffscreenMessage(message: unknown, sender: { id?: string; url?: string }): Promise<boolean>;
  /** `downloads.onChanged` (SPEC-0012): conclui ou falha o job em `saving`. */
  onDownloadChanged(delta: {
    id: number;
    state?: { current?: string };
    error?: { current?: string };
  }): Promise<void>;
}

/** Teto de playlists de variante e de áudio buscadas no resolve da master (SPEC-0015). */
const MAX_EXTRA_PLAYLISTS = 4;

type PlaylistRead =
  | { ok: true; info: HlsInfo; text: string; url: string }
  | {
      ok: false;
      error: 'HLS_FETCH_FAILED' | 'HLS_PARSE_FAILED';
      reason?: string;
      /** Status HTTP da recusa (só `HLS_FETCH_FAILED` por resposta HTTP). */
      status?: number;
    };

function stripQuery(url: string): string {
  return redactUrls(url);
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Casos de uso do background (detect, download, diagnostics) sobre portas — sem APIs de navegador. */
export function createService(deps: ServiceDeps): Service {
  const { diagnostics } = deps;
  const store = deps.store ?? createCandidateStore();
  /** candidateId -> correlationId da detecção que o produziu (atravessa detect -> download). */
  const correlations = new Map<string, string>();
  /** Último resultado de DOM de cada aba (do `detect`), só em memória: base do `cardCount` (SPEC-0025). */
  const lastDom = new Map<number, VideoCandidate[]>();
  /** Trocas de documento (e fechamento) de cada aba: um `detect` só guarda o DOM se nada mudou durante ele. */
  const documents = new Map<number, number>();
  const documentOf = (tabId: number): number => documents.get(tabId) ?? 0;
  /** O DOM visto pertence ao documento que está sendo trocado (SPEC-0024 D7) ou à aba fechada. */
  function dropDom(tabId: number): void {
    lastDom.delete(tabId);
    documents.set(tabId, documentOf(tabId) + 1);
  }
  const jobs: JobManager | undefined =
    deps.jobStore && deps.offscreen
      ? createJobManager({
          store: deps.jobStore,
          offscreen: deps.offscreen,
          downloads: deps.downloads,
          diagnostics,
          extensionId: deps.extensionId,
        })
      : undefined;

  /** ⋃ crossOriginFrames − origem do frame principal − origens com permissão (`permissions.contains`). */
  async function findBlockedOrigins(
    frames: readonly FrameSnapshot[],
    tabUrl: string,
  ): Promise<string[]> {
    const main = frames.find((frame) => frame.frameId === 0);
    const pageOrigin = originOf(main?.snapshot.pageUrl ?? tabUrl) ?? '';
    const seen = [...new Set(frames.flatMap((frame) => frame.snapshot.crossOriginFrames))];
    const granted = new Set<string>();
    await Promise.all(
      seen.map(async (origin) => {
        if (origin === pageOrigin) {
          return;
        }
        const has = await deps.permissions.contains([`${origin}/*`]).catch(() => false);
        if (has) {
          granted.add(origin);
        }
      }),
    );
    return computeBlockedOrigins(seen, pageOrigin, granted);
  }

  async function detect(tabId: number, correlationId: string): Promise<DetectResponse> {
    const startedOn = documentOf(tabId);
    const pageUrl = (await deps.tabs.getUrl(tabId).catch(() => undefined)) ?? '';
    diagnostics.log('info', 'detect.start', correlationId, { tabId, pageUrl });

    let url: URL;
    try {
      url = new URL(pageUrl);
    } catch {
      url = new URL('about:blank');
    }
    const matching = deps.providers.filter((provider) => {
      try {
        return provider.matches(url);
      } catch {
        return false;
      }
    });

    // Um único `executeScript` por detecção: os providers compartilham o resultado e o service
    // reaproveita os frames para calcular as origens bloqueadas.
    let collected: Promise<FrameSnapshot[]> | undefined;
    const scripting: ScriptingPort = {
      collectVideos: (id) => (collected ??= deps.scripting.collectVideos(id)),
    };

    const found = new Map<string, VideoCandidate>();
    let failures = 0;
    for (const provider of matching) {
      try {
        const candidates = await provider.detect({ tabId, pageUrl, scripting });
        diagnostics.count(provider.id, 'detections');
        for (const candidate of candidates) {
          if (!found.has(candidate.id)) {
            found.set(candidate.id, candidate);
          }
        }
      } catch (error) {
        failures += 1;
        diagnostics.log('warn', 'detect.provider_failed', correlationId, {
          tabId,
          providerId: provider.id,
          reason: reasonOf(error),
        });
      }
    }
    if (documentOf(tabId) === startedOn) {
      lastDom.set(tabId, [...found.values()]);
    }

    const networkCandidates = await (deps.network?.forTab(tabId) ?? Promise.resolve([])).catch(
      (error: unknown) => {
        diagnostics.log('warn', 'detect.network_failed', correlationId, {
          tabId,
          reason: reasonOf(error),
        });
        return [] as VideoCandidate[];
      },
    );
    // D1: a falha do DOM só vira página restrita quando a rede da aba também não viu nada.
    if (failures > 0 && failures === matching.length && networkCandidates.length === 0) {
      diagnostics.log('warn', 'detect.restricted', correlationId, { tabId });
      return { ok: false, error: 'RESTRICTED_PAGE' };
    }
    const candidates = mergeCandidates(
      [...found.values()],
      networkCandidates.map((c) => ({ ...c, pageUrl, frameUrl: pageUrl })),
    );
    store.replaceTab(tabId, candidates);
    for (const candidate of candidates) {
      correlations.set(candidate.id, correlationId);
    }
    diagnostics.log('info', 'detect.done', correlationId, {
      tabId,
      count: candidates.length,
      candidates: candidates.map((c) => ({
        providerId: c.providerId,
        mediaUrl: stripQuery(c.mediaUrl),
        protection: c.protection,
        support: c.support,
        kind: c.kind,
        source: c.source,
      })),
    });
    const frames = await collected?.catch((): FrameSnapshot[] => []);
    const blockedOrigins = await findBlockedOrigins(frames ?? [], pageUrl);
    diagnostics.log('info', 'detect.frames', correlationId, {
      tabId,
      frames: frames?.length ?? 0,
      blockedOrigins,
    });
    return { ok: true, candidates, access: { blockedOrigins } };
  }

  /** Memória primeiro; depois o `NetworkStore` (o service worker pode ter reiniciado sem `detect`). */
  async function findCandidate(candidateId: string): Promise<VideoCandidate | undefined> {
    const known = store.find(candidateId);
    if (known) {
      return known;
    }
    return deps.network?.find(candidateId).catch(() => undefined);
  }

  async function download(
    candidateId: string,
    variantIndex: number | undefined,
    audioIndex: number | undefined,
    fallbackId: string,
  ): Promise<DownloadResponse> {
    const correlationId = correlations.get(candidateId) ?? fallbackId;
    const candidate = await findCandidate(candidateId);
    if (!candidate) {
      diagnostics.log('warn', 'download.not_found', correlationId, { candidateId });
      return { ok: false, error: 'CANDIDATE_NOT_FOUND' };
    }
    const fields = {
      candidateId,
      providerId: candidate.providerId,
      mediaUrl: stripQuery(candidate.mediaUrl),
    };
    // Segurança no servidor, nesta ordem: DRM, criptografia, ao vivo (SPEC-0012 §3).
    if (candidate.protection === 'drm') {
      diagnostics.log('warn', 'download.protected', correlationId, fields);
      return { ok: false, error: 'PROTECTED' };
    }
    if (candidate.kind === 'hls') {
      const scope = contextScope(candidate, correlationId, candidateId);
      try {
        return await downloadHls(candidate, variantIndex, audioIndex, correlationId, fields, scope);
      } finally {
        await scope.release();
      }
    }
    if (candidate.support !== 'downloadable') {
      diagnostics.log('warn', 'download.unsupported', correlationId, fields);
      return { ok: false, error: 'UNSUPPORTED' };
    }

    const filename = toFilename({
      title: candidate.title,
      mediaUrl: candidate.mediaUrl,
      mimeType: candidate.mimeType,
    });
    try {
      const downloadId = await deps.downloads.download({ url: candidate.mediaUrl, filename });
      diagnostics.count(candidate.providerId, 'downloadsStarted');
      diagnostics.log('info', 'download.started', correlationId, {
        ...fields,
        filename,
        downloadId,
      });
      return { ok: true, downloadId };
    } catch (error) {
      const reason = reasonOf(error);
      diagnostics.count(candidate.providerId, 'downloadsFailed');
      diagnostics.log('error', 'download.failed', correlationId, { ...fields, filename, reason });
      return { ok: false, error: 'DOWNLOAD_FAILED', reason: redactUrls(reason) };
    }
  }

  function isHttp(url: string): boolean {
    try {
      const { protocol } = new URL(url);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }

  /**
   * Escada de busca de uma operação (SPEC-0016): `requestContext` ausente (flavor public) ou candidato sem
   * `initiatorOrigin` = busca simples. O log registra só "contexto usado: sim/não" e o status, sem URL.
   */
  function contextScope(
    candidate: Pick<VideoCandidate, 'initiatorOrigin'>,
    correlationId: string,
    candidateId: string,
  ): ContextScope {
    return createContextScope({
      fetch: (url) => {
        if (!deps.playlists || !isHttp(url)) {
          return Promise.reject(new Error('playlist indisponível'));
        }
        return deps.playlists.fetchPlaylist(url);
      },
      requestContext: deps.requestContext,
      candidate,
      onContext: ({ used, status }) => {
        diagnostics.log('info', 'hls.context_used', correlationId, { candidateId, used, status });
      },
    });
  }

  /** Busca e interpreta uma playlist; falha de rede vira `fetch`, texto inválido vira `parse`. */
  async function readPlaylist(url: string, scope: ContextScope): Promise<PlaylistRead> {
    let text: string;
    try {
      text = await scope.fetch(url);
    } catch (error) {
      const status = statusOf(error);
      return {
        ok: false,
        error: 'HLS_FETCH_FAILED',
        reason: reasonOf(error),
        ...(status !== undefined && { status }),
      };
    }
    try {
      return { ok: true, info: parseHlsPlaylist(text, url, deps.keyPolicy), text, url };
    } catch (error) {
      return {
        ok: false,
        error: 'HLS_PARSE_FAILED',
        ...(error instanceof HlsParseError ? {} : { reason: reasonOf(error) }),
      };
    }
  }

  /** Extensões típicas de segmento fMP4/CMAF (o caminho, sem consulta/fragmento). */
  const FMP4_SEGMENT = /\.(?:m4s|mp4|m4a|m4v|cmfv|cmfa)(?:[?#]|$)/i;

  type HlsRefusal = Extract<DownloadResponse, { ok: false }>;

  type ApprovedPlaylist =
    | {
        ok: true;
        media: MediaSegments;
        fmp4WithoutInit: boolean;
        encryption?: EncryptionPlan;
      }
    | { ok: false; error: HlsRefusal['error']; event: string };

  /** Busca e aprova uma playlist de mídia (allowlist de criptografia, ao vivo, http(s), byte range). */
  async function approvePlaylist(url: string, scope: ContextScope): Promise<ApprovedPlaylist> {
    const notResolved = {
      ok: false,
      error: 'HLS_NOT_RESOLVED',
      event: 'download.not_resolved',
    } as const;
    let text: string;
    try {
      text = await scope.fetch(url);
    } catch {
      return notResolved;
    }
    try {
      const info = parseHlsPlaylist(text, url, deps.keyPolicy);
      if (info.encrypted) {
        return { ok: false, error: 'ENCRYPTED', event: 'download.encrypted' };
      }
      if (info.type !== 'media') {
        return notResolved;
      }
      if (info.live) {
        return { ok: false, error: 'LIVE', event: 'download.live' };
      }
      let encryption: EncryptionPlan | undefined = undefined;
      if (info.aes128 && deps.keyPolicy) {
        const verdict = deps.keyPolicy.classify(text, url);
        if (verdict.kind === 'aes128') {
          encryption = verdict.plan;
        } else {
          return { ok: false, error: 'ENCRYPTED', event: 'download.encrypted' };
        }
      }
      const media = parseMediaSegments(text, url);
      // fMP4 sem init utilizável: tem EXT-X-MAP sem URI ou segmentos com extensão de fMP4 sem MAP.
      const fmp4WithoutInit =
        !media.fmp4 &&
        (/^\s*#EXT-X-MAP/m.test(text) || media.urls.some((u) => FMP4_SEGMENT.test(u)));
      return {
        ok: true,
        media,
        fmp4WithoutInit,
        ...(encryption !== undefined && { encryption }),
      };
    } catch {
      return notResolved;
    }
  }

  /**
   * Download de HLS (SPEC-0012). Nunca confia no estado guardado: re-busca e re-analisa a playlist da
   * variante escolhida (mesma função de lista de permissão da SPEC-0011) e recusa criptografia/ao vivo.
   */
  async function downloadHls(
    candidate: VideoCandidate,
    variantIndex: number | undefined,
    audioIndex: number | undefined,
    correlationId: string,
    fields: Record<string, unknown>,
    scope: ContextScope,
  ): Promise<DownloadResponse> {
    const refuse = (error: HlsRefusal['error'], event: string): DownloadResponse => {
      diagnostics.log('warn', event, correlationId, { ...fields, error });
      return { ok: false, error } as HlsRefusal;
    };
    if (!jobs) {
      return refuse('UNSUPPORTED', 'download.unsupported');
    }
    const { hls } = candidate;
    // Candidato sem `hls` é desconhecido: nunca é assumido limpo (o popup resolve antes de baixar).
    if (candidate.protection === 'encrypted') {
      return refuse('ENCRYPTED', 'download.encrypted');
    }
    if (hls === undefined) {
      return refuse('HLS_NOT_RESOLVED', 'download.not_resolved');
    }
    if (hls.encrypted) {
      return refuse('ENCRYPTED', 'download.encrypted');
    }
    if (hls.live) {
      return refuse('LIVE', 'download.live');
    }

    let playlistUrl = candidate.mediaUrl;
    let label = 'original';
    const chosen = variantIndex ?? 0;
    if (hls.type === 'master') {
      const variant = hls.variants[chosen];
      if (!variant) {
        return refuse('UNSUPPORTED', 'download.unsupported');
      }
      playlistUrl = variant.url;
      label = variant.label;
    }
    if (!isHttp(playlistUrl)) {
      return refuse('HLS_NOT_RESOLVED', 'download.not_resolved');
    }

    // Faixa de áudio separada (SPEC-0014): `invalid` (índice de outro grupo/inexistente) é recusado.
    const audioTrack = chooseAudio(hls, chosen, audioIndex);
    if (audioTrack === 'invalid') {
      return refuse('UNSUPPORTED', 'download.unsupported');
    }

    // Re-busca as playlists envolvidas (vídeo e, se houver, áudio): são elas (não o master) que decidem,
    // e NENHUMA mídia é pedida antes de todas serem aprovadas.
    const approved = await approvePlaylist(playlistUrl, scope);
    if (!approved.ok) {
      return refuse(approved.error, approved.event);
    }
    const media = approved.media;
    let audioMedia: MediaSegments | undefined;
    let approvedAudio: ApprovedPlaylist | undefined;
    let noInit = approved.fmp4WithoutInit;
    if (audioTrack !== 'none') {
      approvedAudio = await approvePlaylist(audioTrack.url, scope);
      if (!approvedAudio.ok) {
        return refuse(approvedAudio.error, approvedAudio.event);
      }
      audioMedia = approvedAudio.media;
      noInit ||= approvedAudio.fmp4WithoutInit;
      // fMP4 sem EXT-X-MAP utilizável: a playlist não se resolve (antes de qualquer requisição de mídia).
      if (noInit) {
        return refuse('HLS_NOT_RESOLVED', 'download.not_resolved');
      }
    }

    const plan: JobPlan = {
      candidateId: candidate.id,
      providerId: candidate.providerId,
      variantIndex: hls.type === 'master' ? chosen : 0,
      filename: toFilename({ title: candidate.title, label, mediaUrl: candidate.mediaUrl }),
      correlationId,
      urls: media.urls,
      ...(media.initUrl !== undefined && { initUrl: media.initUrl }),
      fmp4: media.fmp4,
      ...(media.ranges !== undefined && { ranges: media.ranges }),
      ...(media.initRange !== undefined && { initRange: media.initRange }),
      ...(approved.encryption !== undefined && { encryption: approved.encryption }),
      ...(audioMedia !== undefined && {
        audio: {
          urls: audioMedia.urls,
          initUrl: audioMedia.initUrl,
          ...(audioMedia.ranges !== undefined && { ranges: audioMedia.ranges }),
          ...(audioMedia.initUrl !== undefined &&
            audioMedia.initRange !== undefined && { initRange: audioMedia.initRange }),
          ...(approvedAudio?.ok === true &&
            approvedAudio.encryption !== undefined && {
              encryption: approvedAudio.encryption,
            }),
        },
      }),
    };

    // Se a busca das playlists precisou do contexto da página, uma regra cobre os hosts do job inteiro (init e
    // segmentos, no offscreen) até ele terminar; a das playlists é trocada por ela antes de qualquer mídia.
    const lease = await acquireJobContext(plan, scope, correlationId);
    await scope.release();
    let created: Awaited<ReturnType<JobManager['create']>>;
    try {
      created = await jobs.create(plan, lease);
    } catch (error) {
      await lease?.release();
      throw error;
    }
    if (!created.ok) {
      await lease?.release();
      return refuse(created.error, 'download.refused');
    }
    diagnostics.count(candidate.providerId, 'downloadsStarted');
    return { ok: true, jobId: created.jobId };
  }

  /** Regra do job (hosts de todas as URLs do plano); falha ao instalar = o job segue sem ela (erro normal da busca). */
  async function acquireJobContext(
    plan: JobPlan,
    scope: ContextScope,
    correlationId: string,
  ): Promise<RequestContextLease | undefined> {
    const hasEncryption =
      (plan.encryption?.keys.length ?? 0) > 0 || (plan.audio?.encryption?.keys.length ?? 0) > 0;
    if ((!scope.used && !hasEncryption) || scope.origin === undefined || !deps.requestContext) {
      return undefined;
    }
    const urls = [
      ...plan.urls,
      ...(plan.initUrl !== undefined ? [plan.initUrl] : []),
      ...(plan.encryption?.keys.map((k) => k.url) ?? []),
      ...(plan.audio?.urls ?? []),
      ...(plan.audio?.initUrl !== undefined ? [plan.audio.initUrl] : []),
      ...(plan.audio?.encryption?.keys.map((k) => k.url) ?? []),
    ];
    const hosts = [...new Set(urls.flatMap((url) => hostOf(url) ?? []))];
    try {
      return await deps.requestContext.acquire({ hosts, origin: scope.origin });
    } catch {
      diagnostics.log('warn', 'job.context_unavailable', correlationId, {
        candidateId: plan.candidateId,
        hosts: hosts.length,
      });
      return undefined;
    }
  }

  /** SPEC-0015: a aba tem outro candidato `file`/`hls` da mesma origem da master (vale buscar as extras). */
  async function hasRelatableCandidates(master: VideoCandidate): Promise<boolean> {
    const origin = originOf(master.mediaUrl);
    if (origin === undefined) {
      return false;
    }
    const fromNetwork = await (deps.network?.forTab(master.tabId) ?? Promise.resolve([])).catch(
      (): VideoCandidate[] => [],
    );
    return [...store.forTab(master.tabId), ...fromNetwork].some(
      (c) =>
        c.id !== master.id &&
        (c.kind === 'file' || c.kind === 'hls') &&
        originOf(c.mediaUrl) === origin,
    );
  }

  async function resolveHlsOnce(
    candidateId: string,
    fallbackId: string,
  ): Promise<ResolveHlsResponse> {
    const correlationId = correlations.get(candidateId) ?? fallbackId;
    const candidate = await findCandidate(candidateId);
    if (candidate?.kind !== 'hls') {
      diagnostics.log('warn', 'hls.not_found', correlationId, { candidateId });
      return { ok: false, error: 'CANDIDATE_NOT_FOUND' };
    }
    // A regra de contexto, se instalada, vale só durante este resolve (sucesso ou falha).
    const scope = contextScope(candidate, correlationId, candidateId);
    try {
      return await resolveCandidate(candidate, correlationId, scope);
    } finally {
      await scope.release();
    }
  }

  async function resolveCandidate(
    candidate: VideoCandidate,
    correlationId: string,
    scope: ContextScope,
  ): Promise<ResolveHlsResponse> {
    const { id: candidateId } = candidate;
    const fields = { candidateId, mediaUrl: stripQuery(candidate.mediaUrl) };
    const fail = (
      error: 'HLS_FETCH_FAILED' | 'HLS_PARSE_FAILED',
      stage: 'playlist' | 'variant',
      reason?: string,
      status?: number,
    ): ResolveHlsResponse => {
      diagnostics.countHls('failed');
      diagnostics.log('warn', 'hls.failed', correlationId, {
        ...fields,
        error,
        stage,
        ...(reason !== undefined && { reason: redactUrls(reason) }),
      });
      return { ok: false, error, ...(status !== undefined && { status }) };
    };

    const first = await readPlaylist(candidate.mediaUrl, scope);
    if (!first.ok) {
      return fail(first.error, 'playlist', first.reason, first.status);
    }
    if (first.info.type === 'subtitles') {
      return fail('HLS_PARSE_FAILED', 'playlist');
    }
    let hls = first.info;
    const best = first.info.variants[0];
    if (first.info.type === 'master' && best) {
      // SPEC-0015: buscas extras (<= 4 variantes, <= 4 áudios, em paralelo) só se a aba tem candidatos
      // relacionáveis; o áudio padrão do grupo da melhor variante (SPEC-0014) é sempre buscado.
      const defaultAudio = chooseAudio(first.info, 0);
      const relatable = await hasRelatableCandidates(candidate);
      // As extras (só para `mediaResources`) vão apenas à origem da master; fora dela são ignoradas.
      const masterOrigin = originOf(candidate.mediaUrl);
      const sameOrigin = (url: string): boolean => originOf(url) === masterOrigin;
      const audioTracks: HlsAudioTrack[] = [];
      if (typeof defaultAudio === 'object') {
        audioTracks.push(defaultAudio);
      }
      if (relatable) {
        for (const track of first.info.audio ?? []) {
          if (
            audioTracks.length < MAX_EXTRA_PLAYLISTS &&
            !audioTracks.includes(track) &&
            sameOrigin(track.url)
          ) {
            audioTracks.push(track);
          }
        }
      }
      const extraVariants = relatable
        ? first.info.variants
            .slice(1, MAX_EXTRA_PLAYLISTS)
            .filter((variant) => sameOrigin(variant.url))
        : [];
      const [second, ...others] = await Promise.all([
        readPlaylist(best.url, scope),
        ...audioTracks.map((track) => readPlaylist(track.url, scope)),
        ...extraVariants.map((variant) => readPlaylist(variant.url, scope)),
      ]);
      if (!second.ok) {
        return fail(second.error, 'variant', second.reason, second.status);
      }
      if (second.info.type !== 'media') {
        return fail('HLS_PARSE_FAILED', 'variant');
      }
      const { durationSec, segmentCount } = second.info;
      const { durationSec: _d, segmentCount: _s, ...master } = first.info;
      // SPEC-0014: playlist de áudio padrão, melhor esforço: criptografada marca o candidato; falha não
      // derruba o resolve nem muda encrypted/live. As extras da SPEC-0015 nunca mudam nada disso.
      const audioRead = typeof defaultAudio === 'object' ? others[0] : undefined;
      const audioEncrypted = audioRead?.ok === true && audioRead.info.encrypted;
      const mediaResources = deriveMediaResources(
        [second, ...others].flatMap((read) => {
          if (!read.ok || read.info.type !== 'media' || read.info.encrypted || read.info.live) {
            return [];
          }
          try {
            return [parseMediaSegments(read.text, read.url)];
          } catch {
            return [];
          }
        }),
      );
      const isAes128 = (first.info.aes128 || second.info.aes128) && !audioEncrypted;
      hls = {
        ...master,
        encrypted: first.info.encrypted || second.info.encrypted || audioEncrypted,
        live: second.info.live,
        fmp4: second.info.fmp4,
        ...(durationSec !== undefined && { durationSec }),
        ...(segmentCount !== undefined && { segmentCount }),
        ...(mediaResources.length > 0 && { mediaResources }),
        ...(isAes128 && { aes128: true }),
      };
    }

    const resolved: VideoCandidate = {
      ...candidate,
      hls,
      // Pela resolução mais recente: nunca deixa `encrypted` velho ao lado de `hls.encrypted: false`.
      ...(candidate.protection !== 'drm' && {
        protection: hls.encrypted ? ('encrypted' as const) : ('none' as const),
      }),
      // Pelo resolve mais recente; `drm` fica como está. Só o download de HLS (SPEC-0012) usa 'downloadable'.
      ...(candidate.protection !== 'drm' && {
        support:
          hls.live || hls.encrypted ? ('unsupported-stream' as const) : ('downloadable' as const),
      }),
    };
    store.update(resolved);
    // A contagem de cartões (SPEC-0025) agrupa pelo candidato resolvido, também quando ele veio do DOM.
    const dom = lastDom.get(candidate.tabId);
    if (dom?.some((c) => c.id === resolved.id)) {
      lastDom.set(
        candidate.tabId,
        dom.map((c) => (c.id === resolved.id ? resolved : c)),
      );
    }
    try {
      await deps.network?.update(candidate.tabId, resolved);
    } catch (error) {
      diagnostics.log('warn', 'hls.store_failed', correlationId, {
        ...fields,
        reason: reasonOf(error),
      });
    }
    diagnostics.countHls('resolved');
    if (hls.encrypted) {
      diagnostics.countHls('encrypted');
    }
    if (hls.live) {
      diagnostics.countHls('live');
    }
    diagnostics.log('info', 'hls.resolved', correlationId, {
      ...fields,
      type: hls.type,
      variants: hls.variants.length,
      segmentCount: hls.segmentCount,
      encrypted: hls.encrypted,
      live: hls.live,
      fmp4: hls.fmp4,
    });
    return { ok: true, hls };
  }

  /**
   * Abas que recebem uma resposta de rede: a própria aba ou, sem aba (`tabId = -1`, service worker do site),
   * as abas abertas da origem do `initiator` (D8). O diagnóstico guarda só a contagem (ADR-0009).
   */
  async function targetTabs(
    response: NetworkResponse,
    openTabs: readonly { id: number; url?: string }[] | undefined,
  ): Promise<number[]> {
    if (response.tabId >= 0) {
      return [response.tabId];
    }
    const origin = initiatorOriginOf(response.initiator);
    if (origin === undefined) {
      return [];
    }
    const tabs = openTabs ?? (await deps.tabs.openTabs?.(origin).catch(() => [])) ?? [];
    const attributed = attributeTabs(origin, tabs);
    if (attributed.length > 0) {
      diagnostics.log('info', 'network.sw_attributed', diagnostics.newCorrelationId(), {
        tabs: attributed.length,
      });
    }
    return attributed;
  }

  /** Resoluções simultâneas do mesmo candidato compartilham uma única busca. */
  const resolving = new Map<string, Promise<ResolveHlsResponse>>();
  function resolveHls(candidateId: string, fallbackId: string): Promise<ResolveHlsResponse> {
    let pending = resolving.get(candidateId);
    if (!pending) {
      pending = resolveHlsOnce(candidateId, fallbackId).finally(() => {
        resolving.delete(candidateId);
      });
      resolving.set(candidateId, pending);
    }
    return pending;
  }

  return {
    async handle(message, sender) {
      const correlationId = diagnostics.newCorrelationId();
      const validation = validateMessage(message, sender, deps.extensionId);
      if (!validation.ok) {
        diagnostics.log('warn', 'message.rejected', correlationId, {
          // O tipo nunca vem de dados do usuário que precisem ser preservados: só um rótulo curto.
          type: typeof message === 'object' && message !== null ? 'object' : typeof message,
          fromSelf: sender.id === deps.extensionId,
        });
        return { ok: false, error: 'INVALID_MESSAGE' };
      }
      const { message: valid } = validation;
      switch (valid.type) {
        case 'detect':
          return detect(valid.tabId, correlationId);
        case 'download':
          return download(valid.candidateId, valid.variantIndex, valid.audioIndex, correlationId);
        case 'diagnostics': {
          const entries = diagnostics.snapshot();
          return { ok: true, entries, text: JSON.stringify(entries) };
        }
        case 'resolveHls':
          return resolveHls(valid.candidateId, correlationId);
        case 'job': {
          const job = await jobs?.get(valid.jobId);
          return job ? { ok: true, job } : { ok: false, error: 'JOB_NOT_FOUND' };
        }
        case 'cancel':
          return (await jobs?.cancel(valid.jobId))
            ? { ok: true }
            : { ok: false, error: 'JOB_NOT_FOUND' };
        case 'network-revision': {
          const revision = await (deps.network?.revision(valid.tabId) ?? Promise.resolve(0)).catch(
            () => 0,
          );
          return { ok: true, revision };
        }
      }
    },
    onOffscreenMessage: (message, sender) =>
      jobs ? jobs.onOffscreenMessage(message, sender) : Promise.resolve(false),
    async onDownloadChanged(delta) {
      await jobs?.onDownloadChanged(delta);
    },
    async onNetworkResponse(response, openTabs) {
      const network = deps.network;
      if (!network) {
        return [];
      }
      const classification = classifyMedia(response);
      const targets = classification ? await targetTabs(response, openTabs) : [];
      if (!classification || targets.length === 0) {
        diagnostics.countNetwork('discarded');
        return [];
      }
      const { kind, mimeType, sizeBytes } = classification;
      const initiatorOrigin = initiatorOriginOf(response.initiator);
      diagnostics.countNetwork(kind);
      diagnostics.log('debug', 'network.captured', diagnostics.newCorrelationId(), {
        tabId: response.tabId,
        kind,
        mediaUrl: stripQuery(response.url),
      });
      const stored: number[] = [];
      for (const tabId of targets) {
        try {
          const candidate: VideoCandidate = {
            id: candidateId(tabId, response.url),
            providerId: 'network',
            tabId,
            pageUrl: '',
            mediaUrl: response.url,
            ...(mimeType !== undefined && { mimeType }),
            ...(sizeBytes !== undefined && { sizeBytes }),
            protection: 'none',
            support: kind === 'file' ? 'downloadable' : 'unsupported-stream',
            frameId: Math.max(response.frameId, 0),
            frameUrl: '',
            kind,
            source: 'network',
            ...(initiatorOrigin !== undefined && { initiatorOrigin }),
          };
          // D5: segmento fMP4 servido como .mp4 na pasta de um manifesto da aba não vira cartão.
          if (kind === 'file' && isManifestSegment(candidate, await network.forTab(tabId))) {
            continue;
          }
          const title =
            response.tabTitle ?? (await deps.tabs.getTitle?.(tabId).catch(() => undefined));
          await network.add(tabId, { ...candidate, ...(title ? { title } : {}) });
          stored.push(tabId);
        } catch (error) {
          // SPEC-0026: sem URL (ADR-0009). `retried` e o contador só quando a gravação falhou mesmo depois
          // da limpeza, do corte e da nova tentativa; erro de leitura só loga.
          const retried = error instanceof NetworkStoreWriteError;
          diagnostics.log('warn', 'network.store_failed', diagnostics.newCorrelationId(), {
            tabId,
            reason: reasonOf(error),
            ...(retried && { retried: true }),
          });
          if (retried) {
            diagnostics.countNetwork('store_failed');
          }
        }
      }
      return stored;
    },
    async clearNetwork(tabId) {
      dropDom(tabId);
      try {
        await deps.network?.clear(tabId);
      } catch (error) {
        diagnostics.log('warn', 'network.clear_failed', diagnostics.newCorrelationId(), {
          tabId,
          reason: reasonOf(error),
        });
      }
    },
    async forgetNetwork(tabId) {
      dropDom(tabId);
      try {
        await deps.network?.forget(tabId);
      } catch (error) {
        diagnostics.log('warn', 'network.clear_failed', diagnostics.newCorrelationId(), {
          tabId,
          reason: reasonOf(error),
        });
      }
    },
    async cardCount(tabId) {
      const network = await (deps.network?.forTab(tabId) ?? Promise.resolve([])).catch(
        (): VideoCandidate[] => [],
      );
      return groupCandidates(mergeCandidates(lastDom.get(tabId) ?? [], network), {
        streamKey: deps.streamKey,
      }).length;
    },
    onTabRemoved(tabId) {
      dropDom(tabId);
      for (const candidate of store.forTab(tabId)) {
        correlations.delete(candidate.id);
      }
      store.removeTab(tabId);
    },
  };
}
