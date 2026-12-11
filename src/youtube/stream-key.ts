/**
 * SPEC-0027 — regra de agrupamento do YouTube, exclusiva do flavor `local` (ADR-0011).
 * Scaffold do contrato: a regra ainda não foi movida para cá.
 */
import type { StreamKeyFn } from '../core/candidates';

export const VD_YOUTUBE_LOCAL_ONLY = 'VD_YOUTUBE_LOCAL_ONLY';

export const streamKey: StreamKeyFn = () => undefined;
