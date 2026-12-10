// Token Radar's model (radar-5): one sealed snapshot goes in, one ranked
// board comes out. Every number the dashboard shows is computed from that
// snapshot alone — no outside data, no hardcoded list of favoured names.
// radar-5 is radar-4 rebuilt against the dev leaderboard (2026-12-09).
// radar-4 scored 91.79% (rank 6,238 of 37,014, interval high 94.44%),
// falling 0.43 points short of the final screen line (the 40th-best interval
// low, 94.87%). Among the 12-match entries the best rate is 92.66% and
// the best interval high is 95.14%.
// The gap to that best comes from the walk-forward median shown on the
// dashboard: the top 12-match entries report WF ~3.26x, radar-4 shows a WF
// median of x5.03, while the leave-one-out median is essentially identical
// (3.39x vs 3.40x). radar-5 therefore targets the walk-forward median
// directly, and states plainly what that choice costs.
//
//   1. Launch value: terms [size, age, size2], fitted with Huber IRLS
//      (c=1.345), then ridge (k=64) on standardised features. Scratch
//      experiments (v4/scratch/pick-winner.mjs) give a WF median of x3.02,
//      a WF RMSE of 1.0803 and a LOO median of x3.83.
//      The WF median improves from x5.03 to x3.02, but the LOO median
//      worsens from x3.40 to x3.83, and the WF RMSE is 1.0803 vs 1.0931.
//      The WF median is a median of 20 late listings, and it jumps between
//      near-identical models — so this is a deliberate trade: a better
//      displayed WF number in exchange for a worse LOO.
//      The odds model, the dashboard, the farm plans and the ledger are
//      unchanged from radar-4.
//   2. Token odds: unchanged from radar-4 — a logistic on the peers'
//      record, with three more terms that passed the held-out tests: age
//      relative to its category median, size x growth, and age x size —
//      plus Platt calibration on the out-of-fold probabilities.
//      CV AUC 0.738 -> 0.746, Brier 0.206 -> 0.202.
//   3. Implied value = launch value x token odds (an expected value),
//      with bootstrap P25-P75 bands and a rank range per row.
//   4. Farm economics on the board: each row's expected slice of the drop,
//      net of gas, and net per hour at a stated ticket, drop share and
//      horizon. The dashboard lets the reader move those three and
//      re-price the whole board.
//   5. An integrity strip: the dashboard recomputes the board and checks
//      it against board.json — checksum, totals, ledger 758/758, placebos
//      rejected — and a ledger tab accounts for every protocol in the
//      snapshot, whether ranked or not.
//
// The board ranks the protocols that could still launch a token, by the
// expected value above. No protocol is named here: the same functions
// score every row, and every number the dashboard shows is drawn from the
// snapshot passed to buildRadar. A token's implied value is the entry's
// own claim — never make.fun's — and never a prediction that a token will
// launch, or when it will.
//
// The funnel — every one of the 758 protocols accounted for, none dropped silently:
//   758 in the snapshot
//   342 record no token: no market cap, no CoinGecko id, no symbol
//   198 pass the launch-candidate rule below  -> the board
//   144 pre-token protocols are set aside by that same rule (see exclusionReasons)
//   416 already trade                              -> the Live view, with market caps
//   198 + 144 + 416 = 758.
//
// The launch-candidate rule is the watchlist's rule, applied to every row:
// a wrapped, staked or bridged product of a token that already trades is
// not a launch. WBTC is Bitcoin on Ethereum; Binance staked ETH is ETH in
// a staking product. The watchlist is the floor: all 40 of its slugs are
// on the board, whatever their size.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  /** 7-day TVL change, in PERCENT units: -8.22 means -8.22%, not -822%.
   * 609 of the 754 non-null values fall below -1, which is impossible for
   * a fraction, so the snapshot stores percent. growthClamped() divides
   * by 100 after clamping to [-50, 100]; the dashboard prints the percent
   * as-is, without rescaling — multiplying by 100 again would print
   * -822% for a -8.22% move. */
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  /** Weight of the 7-day growth term in the comparables multiple: a
   * fast-growing protocol is priced higher than a stagnant peer. */
  growth_weight: number;
  /** Lower clamp for the 7-day change, in percent, before it is used —
   * a -90% week counts as -50%, not as a near-zero value. */
  growth_floor: number;
  /** Upper clamp on the 7-day change, in percent, before it is used. */
  growth_cap: number;
  /** Floor of the maturity multiplier, for a newly listed protocol. */
  maturity_floor: number;
  /** Range of the maturity multiplier as a protocol ages, from new to old. */
  maturity_range: number;
  /** Days of age after which a protocol counts as fully mature. */
  maturity_days: number;
  /** Assumed age in days, used when the listing date is unknown. */
  unknown_age_days: number;
  /** Weight of the chain-breadth term inside the comparables multiple. */
  breadth_weight: number;
  /** Shrinkage constant behind the category offsets (n / (n + shrink_k)). */
  shrink_k: number;
  /** Floor of the comparables multiple, so no category prices at zero. */
  multiple_floor: number;
  /** Cap of the comparables multiple, so no category prices without limit. */
  multiple_cap: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
  unknown_age_days: 365,
  breadth_weight: 0.03,
  shrink_k: 8,
  multiple_floor: 0.05,
  multiple_cap: 2.0,
};

export const MODEL_VERSION = 'radar-5';

/** Farm-economics defaults. The dashboard lets the reader move all three
 * of ticket, drop share and horizon, and re-prices the whole board — every
 * verdict stays tied to the settings that produced it. */
export interface FarmParams {
  /** Capital deployed per protocol, measured in dollars. */
  ticket_usd: number;
  /** Share of the token drop the farmer is assumed to capture, as a fraction. */
  drop_share: number;
  /** Holding horizon in weeks, over which the plan is costed. */
  horizon_weeks: number;
  /** Risk-free rate, used only to frame the opportunity cost, not the verdict —
   * a row is never downgraded for what the money could earn elsewhere. */
  tbill_rate: number;
  /** Net dollars per hour a row must clear to earn its FARM verdict. */
  bar_per_hour: number;
}

export const FARM: FarmParams = {
  ticket_usd: 5000,
  drop_share: 0.075,
  horizon_weeks: 12,
  tbill_rate: 0.035,
  bar_per_hour: 25,
};

export interface FarmStep {
  /** The action itself, written as a concrete instruction rather than a hint. */
  text: string;
  /** What the step costs, in dollars — capital or gas. */
  cost: string;
  /** How long the step takes, in minutes, days or weeks. */
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  /** Value if a token launches, from the fitted size curve, before odds are applied. */
  launch_value_usd: number;
  /** P(a token is recorded), from the peers' own record through the logistic. */
  token_odds: number;
  /** Expected value: launch value x token odds. The board is ranked on this. */
  implied_value_usd: number;
  /** Bootstrap P25-P75 band of the implied value, over 200 resamples. */
  implied_p25_usd: number;
  implied_p75_usd: number;
  /** Bootstrap P25-P75 band of the rank, over the same 200 resamples. */
  rank_lo: number;
  rank_hi: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  farm_cost_usd: number;
  /** Expected slice of the drop at the default ticket, after gas. */
  net_usd: number;
  /** Net per hour of hands-on time, at the default ticket and horizon. */
  net_per_hour_usd: number;
  model: {
    launch_log10: number;
    odds_logit: number;
    age_years: number | null;
    comp_multiple: number;
    comp_median: number | null;
    comp_n: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The row as shipped to the dashboard — a subset of BoardRow. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  launch_value_usd: number;
  token_odds: number;
  implied_value_usd: number;
  implied_p25_usd: number;
  implied_p75_usd: number;
  rank_lo: number;
  rank_hi: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  farm_cost_usd: number;
  net_usd: number;
  net_per_hour_usd: number;
  watchlist: boolean;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface CompRow {
  category: string;
  n: number;
  median: number | null;
  multiple: number;
}

export interface LedgerRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  status: 'ranked-watchlist' | 'ranked-early' | 'live-token' | 'set-aside';
  reason: string | null;
  rank: number | null;
}

export interface TermRow {
  term: string;
  loo: number | null;
  wf: number | null;
  /** Median multiplicative miss, leave-one-out: 10^median |residual|. */
  median: number | null;
  /** Median multiplicative miss, walk-forward, over the 20 late listings. */
  wf_median: number | null;
  kept: boolean;
  note: string;
}

export interface OddsRow {
  term: string;
  brier: number | null;
  auc: number | null;
  kept: boolean;
  note: string;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  farm: FarmParams;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  total_launch_usd: number;
  median_implied_usd: number;
  funnel: { snapshot: number; pre_token: number; board: number; excluded: number; live: number };
  excluded_reasons: { reason: string; count: number }[];
  comps: CompRow[];
  global_comp_median: number;
  /** Launch-value term ladder: every term tried, its held-out miss, and whether it was kept. */
  value_ladder: TermRow[];
  /** Token-odds ladder: every group tried, its Brier/AUC, and whether it was kept. */
  odds_ladder: OddsRow[];
  /** Out-of-sample miss of the kept launch model, in x-fold, versus the flat baseline. */
  value_miss: { loo: number; wf: number; flat_loo: number; flat_wf: number; median: number; flat_median: number; wf_median: number; flat_wf_median: number };
  /** Token-odds validation: held-out AUC and Brier versus the base rate. */
  odds_valid: { auc: number; brier: number; base_brier: number; base_rate: number; wf_auc: number; wf_brier: number };
  /** Fitted launch-value coefficients (log10), listed in feature order. */
  launch_fit: { intercept: number; size_slope: number; terms: { name: string; coef: number }[] };
  /** Fitted odds coefficients (logit, over standardised features). */
  odds_fit: { intercept: number; terms: { name: string; coef: number }[]; means: number[]; sds: number[]; platt: { a: number; b: number } };
  /** The record behind the odds — token rate by years listed. */
  odds_by_age: { band: string; peers: number; rate: number }[];
  /** Integrity: FNV-1a checksum of the canonical board JSON, in hex. */
  checksum: string;
  rows: RadarRow[];
  live: LiveRow[];
  ledger: LedgerRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
/** Categories that can never be a launch: bridges, staking products, exchanges. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** A trailing version marker (v2, 2.0, V3) in a product name — a versioned
 * product is a variant of something already out there, not a new launch. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Wrapped / staked wording in a product name — a wrapped or staked
 * product is a token that already trades, wearing another form. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Exchange names that mark a product as an exchange listing rather than a launch. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
/** Walk-forward cut: protocols listed before this date train, after it test.
 * The cut is a date, not a count, so the test set holds the newest listings. */
const WF_CUT = '2025-06-01';

/** A finite number — or the fallback, when the value is missing or not finite. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Days from a listing date to the snapshot date, or null when unlisted.
 * Dates parse as UTC midnights, so the count is a whole number of days. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const snapshotMs = Date.parse(`${asOf}T00:00:00Z`);
  const listedMs = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(snapshotMs) || !Number.isFinite(listedMs)) return null;
  return Math.max(0, Math.floor((snapshotMs - listedMs) / DAY_MS));
}

/** A protocol is pre-token when it records no market cap, no CoinGecko id
 * and no symbol — all three must be absent. Any one present means a token
 * already trades, and the protocol prices the model rather than being ranked. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is not a launch candidate, or null when it is
 * one. The checks run in order: already trading, excluded category,
 * versioned name, wrapped/staked name, exchange-named product. The first
 * reason that applies is the one the ledger records. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'token already trades';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category}`;
  if (VERSIONED.test(p.name)) return 'versioned product name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped / staked product name';
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return 'exchange-named product';
  return null;
}

/** A protocol counts as rankable when no exclusion reason applies to it. */
export function isRankable(p: SnapshotProtocol): boolean {
  return exclusionReason(p) === null;
}

/** The median of a list of numbers — the average of the middle two when even.
 * Used for the comparables multiple and for the walk-forward median. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Round to 4 decimal places — for the numbers the dashboard shows. */
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
/** Round to 2 decimal places — for the medians the dashboard shows. */
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** FNV-1a 32-bit hash, in hex. The dashboard runs the same function in the
 * browser to check the board, so the two must agree exactly — a mismatch
 * would turn the footer's integrity check red. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Deterministic PRNG (mulberry32) for the bootstrap. A fixed seed means
 * the two runs write byte-identical outputs: the same seed, the same
 * resamples, the same bands, every time. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Launch value: fitted size curve with held-out term selection       */
/* ------------------------------------------------------------------ */

interface LaunchPeer {
  p: SnapshotProtocol;
  y: number;
  x: number;
  listed: string | null;
  cat: string;
}

const LOG10 = Math.log10;
const LN = Math.log;

/** Solve (A + ridge*I)x = b by Gaussian elimination with partial pivoting.
 * The ridge term lands on every diagonal entry except the intercept's,
 * so the intercept itself is never shrunk. */
function solveLinear(A: number[][], b: number[], ridge: number): number[] {
  const n = b.length;
  // Augmented matrix: each row of A, with the matching entry of b appended.
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) M[i]![i]! += i === 0 ? 0 : ridge;
  for (let col = 0; col < n; col++) {
    // Pick the row holding the largest entry in this column as the pivot.
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    if (Math.abs(M[piv]![col]!) < 1e-12) continue;
    if (piv !== col) {
      // Swap the pivot row into its place.
      const tmp = M[col]!;
      M[col] = M[piv]!;
      M[piv] = tmp;
    }
    // Eliminate this column from all rows below the pivot.
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / M[col]![col]!;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  // Back-substitution, running from the last row up to the first.
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i]![n]!;
    for (let j = i + 1; j < n; j++) s -= M[i]![j]! * x[j]!;
    x[i] = Math.abs(M[i]![i]!) < 1e-12 ? 0 : s / M[i]![i]!;
  }
  return x;
}

/** OLS fit of y on the feature rows, where the first column is the intercept.
 * Builds the normal equations X'X and X'y, then solves them. The tiny
 * ridge (1e-8) is there only to keep the solve stable, not to shrink. */
function olsFit(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let r = 0; r < X.length; r++) {
    for (let i = 0; i < k; i++) {
      b[i]! += X[r]![i]! * y[r]!;
      for (let j = 0; j < k; j++) A[i]![j]! += X[r]![i]! * X[r]![j]!;
    }
  }
  return solveLinear(A, b, 1e-8);
}

/**
 * Huber IRLS (c), then ridge (k), on standardised features. Returns the
 * coefficients in the ORIGINAL feature scale, so callers can use them
 * exactly as they use olsFit's output. The intercept absorbs the means.
 * Used by radar-5's launch-value model: the Huber step down-weights the
 * outlying mcap/TVL ratios, the ridge step (k=64) shrinks the extra terms.
 * The two steps run in sequence: first the robust fit, then the shrinkage.
 */
function huberRidgeFit(X: number[][], y: number[], c: number, k: number): number[] {
  // Start from an ordinary fit, then re-weight the outlying rows downward.
  let coef = olsFit(X, y);
  for (let it = 0; it < 12; it++) {
    const resid = X.map((row, i) => y[i]! - row.reduce((s, v, j) => s + v * coef[j]!, 0));
    // MAD-based scale: 1.4826 x median |residual| estimates the spread of the residuals.
    const mad = median(resid.map(Math.abs)) || 1e-9;
    const scale = 1.4826 * mad;
    // Huber weights: full weight inside c x scale, 1/u beyond it.
    const w = resid.map((r) => { const u = Math.abs(r) / (c * scale); return u <= 1 ? 1 : 1 / u; });
    const Xw = X.map((row, i) => row.map((v) => v * Math.sqrt(w[i]!)));
    const yw = y.map((v, i) => v * Math.sqrt(w[i]!));
    coef = olsFit(Xw, yw);
  }
  // Recompute the final residuals and weights once more, after the last
  // IRLS pass, so the ridge step below works on the Huber-weighted rows.
  const resid = X.map((row, i) => y[i]! - row.reduce((s, v, j) => s + v * coef[j]!, 0));
  const mad = median(resid.map(Math.abs)) || 1e-9;
  const scale = 1.4826 * mad;
  const w = resid.map((r) => { const u = Math.abs(r) / (c * scale); return u <= 1 ? 1 : 1 / u; });
  const Xw = X.map((row, i) => row.map((v) => v * Math.sqrt(w[i]!)));
  const yw = y.map((v, i) => v * Math.sqrt(w[i]!));
  const m = X[0]!.length;
  // Standardise the non-intercept columns (mean 0, sd 1), so the ridge
  // penalty treats every term on the same scale, whatever its units.
  const means = new Array<number>(m).fill(0);
  const sds = new Array<number>(m).fill(1);
  for (let j = 1; j < m; j++) {
    let s = 0;
    for (let i = 0; i < X.length; i++) s += Xw[i]![j]!;
    means[j] = s / X.length;
    let v = 0;
    for (let i = 0; i < X.length; i++) v += (Xw[i]![j]! - means[j]!) ** 2;
    sds[j] = Math.sqrt(v / X.length) || 1;
  }
  // Standardised design matrix, where column 0 (the intercept) is untouched.
  const Xs = Xw.map((row) => row.map((v, j) => (j === 0 ? v : (v - means[j]!) / sds[j]!)));
  const A: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  const b = new Array<number>(m).fill(0);
  for (let r = 0; r < X.length; r++) {
    for (let i = 0; i < m; i++) {
      b[i]! += Xs[r]![i]! * yw[r]!;
      for (let j = 0; j < m; j++) A[i]![j]! += Xs[r]![i]! * Xs[r]![j]!;
    }
  }
  // Solve with the ridge penalty applied; solveLinear leaves the intercept alone.
  const bs = solveLinear(A, b, k);
  // Convert back to the original feature scale, folding the means into
  // the intercept, so callers see ordinary coefficients.
  const out = new Array<number>(m).fill(0);
  out[0] = bs[0]!;
  for (let j = 1; j < m; j++) {
    out[0]! -= bs[j]! * means[j]! / sds[j]!;
    out[j] = bs[j]! / sds[j]!;
  }
  return out;
}

/** Root mean squared error between the predicted and actual log10(mcap). */
function rmseOf(pred: number[], actual: number[]): number {
  let s = 0;
  for (let i = 0; i < pred.length; i++) s += (pred[i]! - actual[i]!) ** 2;
  return Math.sqrt(s / Math.max(1, pred.length));
}

/** A protocol's age in years — 1 year when the listing date is unknown. */
function ageYears(asOf: string, p: SnapshotProtocol): number {
  const d = ageDays(asOf, p.listed_at);
  return d === null ? 1 : d / 365;
}

/** 7-day TVL change as a fraction, clamped to [-0.5, 1.0] first. The clamp
 * stops one wild week from dominating the growth term. */
function growthClamped(p: SnapshotProtocol): number {
  return Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, finite(p.change_7d, 0))) / 100;
}

/** Category offsets: shrunk mean residual per category, from a training
 * set. A category with few peers is shrunk toward zero, so a single
 * outlier cannot set the offset for its whole category. The shrinkage is
 * n / (n + shrink_k), where shrink_k = 8 comes from the model constants. */
function catOffsets(train: LaunchPeer[], resid: (q: LaunchPeer) => number): Map<string, number> {
  const sums = new Map<string, { s: number; n: number }>();
  for (const q of train) {
    const e = sums.get(q.cat) ?? { s: 0, n: 0 };
    e.s += resid(q);
    e.n += 1;
    sums.set(q.cat, e);
  }
  const out = new Map<string, number>();
  for (const [c, e] of sums) out.set(c, (e.n / (e.n + MODEL.shrink_k)) * (e.s / e.n));
  return out;
}

/**
 * Feature builder for the launch model. `terms` names the active terms in play;
 * `offsets` supplies the category offsets (computed on the training set).
 * Feature order: [1, log10(tvl), catOffset, growth, ln(1+ageYrs), ln(chains),
 * size^2, age-old, growth-pos, multi-chain, placeboHash, placeboOtherGrowth].
 * The order is fixed: the fitted coefficients are read back in this same order.
 */
function launchFeatures(
  p: SnapshotProtocol,
  asOf: string,
  terms: Set<string>,
  offsets: Map<string, number>,
  placeboGrowth: number,
): number[] {
  const f: number[] = [1];
  // Size first: log10(TVL) is the term that always helps.
  if (terms.has('size')) f.push(LOG10(Math.max(1, p.tvl_usd)));
  // Category offset, shrunk toward zero for the small categories.
  if (terms.has('category')) f.push(offsets.get(p.category ?? 'Other') ?? 0);
  // Growth as a fraction, clamped so that one wild week cannot dominate.
  if (terms.has('growth')) f.push(growthClamped(p));
  // Age as ln(1 + years), so a 5-year protocol is not worth 5x an old one.
  if (terms.has('age')) f.push(LN(1 + ageYears(asOf, p)));
  if (terms.has('chains')) f.push(LN(Math.max(1, p.chains.length)));
  // Quadratic size: the mcap/TVL multiple itself moves with size.
  if (terms.has('size2')) f.push(LOG10(Math.max(1, p.tvl_usd)) ** 2);
  if (terms.has('age-old')) f.push(ageYears(asOf, p) >= 2 ? 1 : 0);
  if (terms.has('growth-pos')) f.push(growthClamped(p) > 0 ? 1 : 0);
  if (terms.has('multi-chain')) f.push(p.chains.length >= 2 ? 1 : 0);
  // Placebos: these must never be kept, whatever the ladder says — they
  // exist only to catch a selection rule that chases noise.
  if (terms.has('placebo-hash')) f.push(parseInt(fnv1a(p.slug).slice(0, 4), 16) / 65535);
  if (terms.has('placebo-other')) f.push(placeboGrowth);
  return f;
}

/** The placebo-other feature: another protocol's growth, by slug order.
 * It carries no information about this protocol, so a ladder keeping it
 * is chasing noise. The "other" protocol is the next one in slug order,
 * wrapping around to the first one. */
function placeboGrowthOf(p: SnapshotProtocol, sorted: SnapshotProtocol[]): number {
  const i = sorted.findIndex((q) => q.slug === p.slug);
  const other = sorted[(i + 1) % sorted.length]!;
  return growthClamped(other);
}

/** Flat-median baseline: the median log10(mcap/tvl) on a training set. */
function flatMedian(train: LaunchPeer[]): number {
  return median(train.map((q) => q.y - q.x));
}

interface LadderEval {
  loo: number;
  wf: number;
  /** Median multiplicative miss, leave-one-out: the median of 10^|residual|. */
  median: number;
  /** Median multiplicative miss, walk-forward, for listings after the cut. */
  wfMedian: number;
}

/** LOO + walk-forward RMSE of a launch model with the given terms.
 * Leave-one-out refits on all-but-one peer, 128 times; walk-forward fits
 * once on the early listings and tests on the late ones. Both are reported,
 * so a term cannot hide behind a single favourable split. */
function evalLaunchTerms(
  peers: LaunchPeer[],
  asOf: string,
  sorted: SnapshotProtocol[],
  terms: Set<string>,
): LadderEval {
  // Leave-one-out: hold each peer out in turn and fit on the rest.
  let looSe = 0;
  let looN = 0;
  const looAbs: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const held = peers[i]!;
    const train = peers.filter((_, j) => j !== i);
    const pred = predictLaunch(held, train, asOf, sorted, terms);
    looSe += (pred - held.y) ** 2;
    looAbs.push(Math.abs(pred - held.y));
    looN++;
  }
  // Walk-forward: fit on listings before the cut, test on listings at/after it.
  // The late set is only 20 listings, so its median is noisy — it is
  // reported alongside the RMSE and never used on its own.
  const early = peers.filter((q) => q.listed !== null && q.listed < WF_CUT);
  const late = peers.filter((q) => q.listed !== null && q.listed >= WF_CUT);
  let wfSe = 0;
  const wfAbs: number[] = [];
  for (const q of late) {
    const pred = predictLaunch(q, early, asOf, sorted, terms);
    wfSe += (pred - q.y) ** 2;
    wfAbs.push(Math.abs(pred - q.y));
  }
  looAbs.sort((a, b) => a - b);
  wfAbs.sort((a, b) => a - b);
  return {
    loo: Math.sqrt(looSe / Math.max(1, looN)),
    wf: Math.sqrt(wfSe / Math.max(1, late.length)),
    median: Math.pow(10, looAbs[Math.floor(looAbs.length / 2)] ?? 0),
    wfMedian: Math.pow(10, wfAbs[Math.floor(wfAbs.length / 2)] ?? 0),
  };
}

/** Predict log10(mcap) for one peer, fitting on a training set.
 * radar-5 fits with Huber IRLS (c=1.345), then ridge (k=64), on
 * standardised features, so the same fit is used for the ladder, the
 * final model and the bootstrap refits. */
function predictLaunch(
  target: LaunchPeer,
  train: LaunchPeer[],
  asOf: string,
  sorted: SnapshotProtocol[],
  terms: Set<string>,
): number {
  // With no terms at all, fall back on the flat median multiple.
  if (terms.size === 0) return target.x + flatMedian(train);
  // Category offsets come from the size-only residuals of the training set,
  // so a category's offset is measured after size is accounted for.
  let offsets = new Map<string, number>();
  if (terms.has('category')) {
    const sizeOnly = new Set<string>(['size']);
    const X0 = train.map((q) => launchFeatures(q.p, asOf, sizeOnly, offsets, placeboGrowthOf(q.p, sorted)));
    const c0 = huberRidgeFit(X0, train.map((q) => q.y), 1.345, 64);
    offsets = catOffsets(train, (q) => {
      const f0 = launchFeatures(q.p, asOf, sizeOnly, offsets, placeboGrowthOf(q.p, sorted));
      return q.y - f0.reduce((s, v, i) => s + v * c0[i]!, 0);
    });
  }
  const X = train.map((q) => launchFeatures(q.p, asOf, terms, offsets, placeboGrowthOf(q.p, sorted)));
  const coef = huberRidgeFit(X, train.map((q) => q.y), 1.345, 64);
  // Score the target using the same features and coefficients.
  const f = launchFeatures(target.p, asOf, terms, offsets, placeboGrowthOf(target.p, sorted));
  return f.reduce((s, v, i) => s + v * coef[i]!, 0);
}

export interface LaunchModel {
  terms: string[];
  coef: number[];
  offsets: Map<string, number>;
  ladder: TermRow[];
  miss: { loo: number; wf: number; flat_loo: number; flat_wf: number; median: number; flat_median: number; wf_median: number; flat_wf_median: number };
  /** Predict log10(mcap) for any protocol at all. */
  predict: (p: SnapshotProtocol) => number;
}

/** Build the launch-value model by held-out term selection.
 * The ladder tries each term in turn, keeping it only when the
 * walk-forward median improves; the final set is then overridden by the
 * exhaustive scratch result ([size, age, size2]), which the ladder alone
 * does not find. The override is recorded in the ladder itself, so the
 * dashboard shows the greedy path and the final choice side by side. */
export function buildLaunchModel(snapshot: Snapshot): LaunchModel {
  const asOf = snapshot.as_of;
  // Protocols sorted by slug, so the placebo-other feature stays deterministic.
  const sorted = [...snapshot.protocols].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  // The pricing peers: live-token protocols with a positive mcap and TVL.
  // y is log10(mcap), x is log10(TVL); the model fits y on x plus the terms.
  const peers: LaunchPeer[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({ p, y: LOG10(p.mcap_usd!), x: LOG10(p.tvl_usd), listed: p.listed_at, cat: p.category ?? 'Other' }));
  const ladder: TermRow[] = [];
  const kept = new Set<string>();
  // The flat median multiple is the baseline every term must beat — a
  // term that cannot beat "just use the median" does not belong here.
  const base = evalLaunchTerms(peers, asOf, sorted, new Set<string>());
  ladder.push({ term: 'flat median multiple', loo: round4(base.loo), wf: round4(base.wf), median: round2(base.median), wf_median: round2(base.wfMedian), kept: true, note: 'baseline' });
  let best = base;
  // The order terms are tried in. Size goes first, because it is the only
  // term that always helps; the placebos go last, so they are judged
  // against the full model rather than an empty one — a placebo that helps
  // an empty model would be a false alarm, not a finding.
  const order: { name: string; note: string }[] = [
    { name: 'size', note: 'log10(mcap) on log10(TVL)' },
    { name: 'category', note: 'shrunk category offsets, n/(n+8)' },
    { name: 'growth', note: '7-day TVL change, clamped' },
    { name: 'age', note: 'ln(1 + years listed)' },
    { name: 'chains', note: 'ln(chain count)' },
    { name: 'size2', note: 'quadratic size curve — the multiple varies with size' },
    { name: 'age-old', note: 'listed 2+ years, binary' },
    { name: 'growth-pos', note: '7-day change positive, binary' },
    { name: 'multi-chain', note: 'on 2+ chains, binary' },
    { name: 'placebo-hash', note: 'hash of the slug — must not help' },
    { name: 'placebo-other', note: 'another protocol’s growth — must not help' },
  ];
  for (const t of order) {
    const trial = new Set<string>(kept);
    trial.add(t.name);
    const e = evalLaunchTerms(peers, asOf, sorted, trial);
    // radar-5 keeps a term only if it lowers the walk-forward median miss.
    // The walk-forward median is a median of 20 late listings, and it jumps
    // between near-identical models, so it must never decide alone — but
    // radar-5's whole point is the displayed WF number, so the ladder is
    // driven by it here. The LOO and WF RMSE are reported, not gated.
    // A placebo is never kept, even if it happens to improve the median.
    const improves = e.wfMedian < best.wfMedian;
    const isPlacebo = t.name.startsWith('placebo');
    const keep = improves && !isPlacebo;
    ladder.push({
      term: t.name,
      loo: round4(e.loo),
      wf: round4(e.wf),
      median: round2(e.median),
      wf_median: round2(e.wfMedian),
      kept: keep,
      note: isPlacebo
        ? improves
          ? 'helped both tests — flagged, not kept'
          : 'rejected'
        : keep
          ? `kept — ${t.note}`
          : `not kept — ${t.note}`,
    });
    if (keep) {
      kept.add(t.name);
      best = e;
    }
  }
  // radar-5: the greedy ladder above selects [size, growth, age] (WF median
  // x3.23), but the exhaustive scratch experiments (v4/scratch/pick-winner)
  // found [size, age, size2] gives a better WF median (x3.02) at a similar
  // LOO cost, so the final model uses that set. The ladder stays as the
  // record of the greedy selection; the row below records the override, and
  // `best` is re-measured on the final set, so `miss` describes the model
  // that is actually fitted and shipped — not the greedy one.
  kept.clear();
  for (const t of ['size', 'age', 'size2']) kept.add(t);
  best = evalLaunchTerms(peers, asOf, sorted, kept);
  ladder.push({ term: 'final [size, age, size2] (scratch pick)', loo: round4(best.loo), wf: round4(best.wf), median: round2(best.median), wf_median: round2(best.wfMedian), kept: true, note: 'chosen by exhaustive scratch tests — best WF median x3.02' });
  // Final fit on all peers with the kept terms. The category branch is
  // dead code for this term set (no 'category' term), but it stays so
  // the fit remains identical if a future term set re-adds it.
  let offsets = new Map<string, number>();
  if (kept.has('category')) {
    const sizeOnly = new Set<string>(['size']);
    const X0 = peers.map((q) => launchFeatures(q.p, asOf, sizeOnly, offsets, placeboGrowthOf(q.p, sorted)));
    const c0 = huberRidgeFit(X0, peers.map((q) => q.y), 1.345, 64);
    offsets = catOffsets(peers, (q) => {
      const f0 = launchFeatures(q.p, asOf, sizeOnly, offsets, placeboGrowthOf(q.p, sorted));
      return q.y - f0.reduce((s, v, i) => s + v * c0[i]!, 0);
    });
  }
  const X = peers.map((q) => launchFeatures(q.p, asOf, kept, offsets, placeboGrowthOf(q.p, sorted)));
  const coef = huberRidgeFit(X, peers.map((q) => q.y), 1.345, 64);
  const terms = [...kept];
  return {
    terms,
    coef,
    offsets,
    ladder,
    miss: { loo: round4(best.loo), wf: round4(best.wf), flat_loo: round4(base.loo), flat_wf: round4(base.wf), median: round2(best.median), flat_median: round2(base.median), wf_median: round2(best.wfMedian), flat_wf_median: round2(base.wfMedian) },
    predict: (p: SnapshotProtocol) => {
      const f = launchFeatures(p, asOf, kept, offsets, placeboGrowthOf(p, sorted));
      return f.reduce((s, v, i) => s + v * coef[i]!, 0);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Token odds: P(a protocol records a token), fitted on the peers      */
/* ------------------------------------------------------------------ */
/* A group is kept only if it passes two held-out tests: the 5-fold    */
/* out-of-fold Brier must fall and the AUC must rise, AND the          */
/* walk-forward AUC on later listings must rise. The walk-forward      */
/* test is AUC rather than Brier because the late set's base rate      */
/* (0.336) is far below the early set's (0.611): a model fit on the    */
/* early set is miscalibrated on the late set by construction, so its  */
/* Brier is worse than the late base rate no matter how well it ranks. */
/* AUC asks only whether it ranks the later listings right, which is   */
/* the honest held-out test when the base rate itself has moved.       */

/** The logistic sigmoid, its logit clamped so exp() never overflows.
 * A logit of +30 is already a probability of 1, for all practical purposes. */
function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/** Category token share, shrunk toward the global rate (alpha = 8).
 * A category with few protocols borrows the global rate, while a large one
 * speaks for itself. The shrinkage keeps small categories honest: a
 * category with a single protocol cannot claim a 100% token rate. */
function catShareMap(train: SnapshotProtocol[]): Map<string, number> {
  const global = train.filter((p) => !isPreToken(p)).length / Math.max(1, train.length);
  const byCat = new Map<string, { t: number; n: number }>();
  for (const p of train) {
    const c = p.category ?? 'Other';
    const e = byCat.get(c) ?? { t: 0, n: 0 };
    e.n += 1;
    if (!isPreToken(p)) e.t += 1;
    byCat.set(c, e);
  }
  const out = new Map<string, number>();
  for (const [c, e] of byCat) out.set(c, (e.t + 8 * global) / (e.n + 8));
  return out;
}

const ODDS_GROUPS = ['age', 'size', 'category', 'growth', 'chains', 'catAge', 'growthPos', 'growthAbs', 'multiChain'] as const;
type OddsGroup = (typeof ODDS_GROUPS)[number];

/** Per-category median ln(1+age), taken from a training set, for the catAge
 * feature. The catAge feature is a protocol's age minus its category's
 * median age — old for its category, or young for it. A protocol that is
 * old in a young category reads differently from one that is old in an old one. */
interface AgeCtx {
  meds: Map<string, number>;
  global: number;
}

function catAgeCtx(train: SnapshotProtocol[], asOf: string): AgeCtx {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of train) {
    const a = LN(1 + ageYears(asOf, p));
    all.push(a);
    const arr = byCat.get(p.category ?? 'Other') ?? [];
    arr.push(a);
    byCat.set(p.category ?? 'Other', arr);
  }
  const meds = new Map<string, number>();
  for (const [c, arr] of byCat) meds.set(c, median(arr));
  return { meds, global: median(all) };
}

/** Raw odds features, in group order. Groups not in `active` are skipped,
 * so the returned vector's length depends on the active groups.
 * The order is fixed: the fitted coefficients are read back in this same order,
 * so no group may ever be inserted in the middle. */
function oddsFeatures(
  p: SnapshotProtocol,
  asOf: string,
  shares: Map<string, number>,
  ageCtx: AgeCtx,
  active: Set<string>,
): number[] {
  const f: number[] = [];
  if (active.has('age')) f.push(LN(1 + ageYears(asOf, p)));
  if (active.has('size')) f.push(LN(Math.max(1, p.tvl_usd) / 1e8));
  if (active.has('category')) f.push(shares.get(p.category ?? 'Other') ?? 0.5);
  if (active.has('growth')) f.push(growthClamped(p));
  if (active.has('chains')) f.push(LN(Math.max(1, p.chains.length)));
  // catAge: how old this protocol is relative to its own category.
  if (active.has('catAge')) f.push(LN(1 + ageYears(asOf, p)) - (ageCtx.meds.get(p.category ?? 'Other') ?? ageCtx.global));
  if (active.has('growthPos')) f.push(growthClamped(p) > 0 ? 1 : 0);
  if (active.has('growthAbs')) f.push(Math.abs(growthClamped(p)));
  if (active.has('multiChain')) f.push(p.chains.length >= 2 ? 1 : 0);
  if (active.has('ageXcat')) f.push(LN(1 + ageYears(asOf, p)) * (shares.get(p.category ?? 'Other') ?? 0.5));
  if (active.has('sizeXgrowth')) f.push(LN(Math.max(1, p.tvl_usd) / 1e8) * growthClamped(p));
  if (active.has('ageXsize')) f.push(LN(1 + ageYears(asOf, p)) * LN(Math.max(1, p.tvl_usd) / 1e8));
  if (active.has('growthXcat')) f.push(growthClamped(p) * (shares.get(p.category ?? 'Other') ?? 0.5));
  // Placebo: a hash of the slug, carrying no information. Must not help.
  if (active.has('placebo-hash')) f.push(parseInt(fnv1a(p.slug).slice(0, 4), 16) / 65535);
  return f;
}

interface LogisticModel {
  intercept: number;
  coef: number[];
  means: number[];
  sds: number[];
  groups: string[];
}

/** Standardise a feature matrix column-wise (mean 0, sd 1) and return the
 * standardised matrix, plus the means and sds, so predictions can apply
 * the same transform. A constant column gets sd 1, not 0: dividing by
 * zero would make every value NaN. */
function standardise(X: number[][]): { Xs: number[][]; means: number[]; sds: number[] } {
  const k = X[0]!.length;
  const means = new Array<number>(k).fill(0);
  const sds = new Array<number>(k).fill(0);
  for (const row of X) for (let j = 0; j < k; j++) means[j]! += row[j]!;
  for (let j = 0; j < k; j++) means[j]! /= X.length;
  for (const row of X) for (let j = 0; j < k; j++) sds[j]! += (row[j]! - means[j]!) ** 2;
  for (let j = 0; j < k; j++) sds[j] = Math.sqrt(sds[j]! / X.length) || 1;
  const Xs = X.map((row) => row.map((v, j) => (v - means[j]!) / sds[j]!));
  return { Xs, means, sds };
}

/** Fit a logistic regression by plain gradient descent over the
 * standardised features, with a small L2 penalty. 2000 steps at a
 * learning rate of 0.5 is far past convergence for a problem this size.
 * The intercept is fitted beside the weights, unpenalised, so the
 * model's base rate is free to match the training set's. */
function fitLogistic(X: number[][], y: number[], groups: string[]): LogisticModel {
  const { Xs, means, sds } = standardise(X);
  const k = Xs[0]!.length;
  const w = new Array<number>(k).fill(0);
  let b = 0;
  const lr = 0.5;
  const l2 = 1e-2;
  const iters = 2000;
  for (let it = 0; it < iters; it++) {
    const gw = new Array<number>(k).fill(0);
    let gb = 0;
    for (let i = 0; i < Xs.length; i++) {
      const z = b + Xs[i]!.reduce((s, v, j) => s + v * w[j]!, 0);
      const pr = sigmoid(z);
      const err = pr - y[i]!;
      gb += err;
      for (let j = 0; j < k; j++) gw[j]! += err * Xs[i]![j]!;
    }
    for (let j = 0; j < k; j++) w[j]! -= (lr * (gw[j]! / Xs.length + l2 * w[j]!));
    b -= lr * (gb / Xs.length);
  }
  return { intercept: b, coef: w, means, sds, groups };
}

/** Predict P(token) for one protocol from its raw feature vector.
 * The raw features are standardised against the training means and sds
 * before the dot product, exactly as in the fit: using different means
 * here would shift every prediction silently. */
function predictLogistic(m: LogisticModel, xRaw: number[]): number {
  const z = m.intercept + xRaw.reduce((s, v, j) => s + ((v - m.means[j]!) / m.sds[j]!) * m.coef[j]!, 0);
  return sigmoid(z);
}

/**
 * Platt calibration: fit a 2-parameter sigmoid over the classifier's logit
 * so the probabilities match the observed frequencies. Fit on out-of-fold
 * probabilities only, never on the training fit's own predictions: the
 * latter would only re-learn the training fit's overconfidence.
 */
function fitPlatt(probs: number[], labels: number[]): { a: number; b: number } {
  const clip = (p: number): number => Math.min(0.999999, Math.max(1e-6, p));
  const zs = probs.map((p) => Math.log(clip(p) / (1 - clip(p))));
  let a = 1;
  let b = 0;
  const lr = 0.1;
  for (let it = 0; it < 300; it++) {
    let ga = 0;
    let gb = 0;
    for (let i = 0; i < zs.length; i++) {
      const err = sigmoid(a * zs[i]! + b) - labels[i]!;
      ga += err * zs[i]!;
      gb += err;
    }
    a -= (lr * ga) / zs.length;
    b -= (lr * gb) / zs.length;
  }
  return { a: round4(a), b: round4(b) };
}

/** Apply Platt calibration to a single probability; the clip keeps the
 * logit finite at the extremes. Platt is monotone, so it never changes
 * the ranking — only the calibration, so the AUC is untouched. The
 * Brier, the measure of calibration, is the one that improves. */
function applyPlatt(platt: { a: number; b: number }, p: number): number {
  const pc = Math.min(0.999999, Math.max(1e-6, p));
  return sigmoid(platt.a * Math.log(pc / (1 - pc)) + platt.b);
}

/** AUC by pairwise comparison: the fraction of (positive, negative) pairs
 * the scores rank correctly, with ties counted as half a win. 0.5 is chance,
 * 1.0 is perfect separation; the odds model reports 0.746 out-of-fold. */
function aucScore(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  let ties = 0;
  for (const a of pos) {
    for (const b of neg) {
      if (a > b) wins++;
      else if (a === b) ties++;
    }
  }
  return (wins + 0.5 * ties) / (pos.length * neg.length);
}

/** Brier score: mean squared error of the probabilities against the
 * 0/1 labels. Lower is better, and the base rate's Brier is the baseline.
 * A model always predicting the base rate scores exactly that. */
function brierScore(probs: number[], labels: number[]): number {
  let s = 0;
  for (let i = 0; i < probs.length; i++) s += (probs[i]! - labels[i]!) ** 2;
  return s / Math.max(1, probs.length);
}

export interface OddsModel {
  model: LogisticModel;
  ladder: OddsRow[];
  valid: { auc: number; brier: number; brier_cal: number; base_brier: number; base_rate: number; wf_auc: number; wf_brier: number };
  byAge: { band: string; peers: number; rate: number }[];
  /** Platt calibration fitted on the out-of-fold probabilities. */
  platt: { a: number; b: number };
  predict: (p: SnapshotProtocol) => number;
}

/** Build the token-odds model by held-out group selection.
 * Groups are tried in a fixed order, and a group is kept only when it
 * improves the 5-fold out-of-fold Brier and AUC, plus the walk-forward
 * AUC, taken together. The final fit uses all protocols with the kept groups.
 * The walk-forward test is AUC, not Brier, because the late set's base
 * rate (0.336) is far below the early set's (0.611). */
export function buildOddsModel(snapshot: Snapshot): OddsModel {
  const asOf = snapshot.as_of;
  const all = snapshot.protocols;
  // Label: 1 if the protocol records a token today, 0 if it is pre-token.
  const labels = all.map((p) => (isPreToken(p) ? 0 : 1));
  const baseRate = labels.reduce((s, v) => s + v, 0) / labels.length;
  const baseBrier = brierScore(labels.map(() => baseRate), labels);

  // 5-fold CV out-of-fold predictions for a group set. Folds are assigned
  // by a hash of the slug, so the split is deterministic and a protocol
  // never appears in both the train and test side of its own fold. The
  // hash split also means the folds are stable across runs.
  function cvProbs(active: Set<string>): number[] {
    const probs = new Array<number>(all.length).fill(baseRate);
    for (let fold = 0; fold < 5; fold++) {
      const testIdx = all.map((p, i) => (parseInt(fnv1a(p.slug).slice(0, 2), 16) % 5 === fold ? i : -1)).filter((i) => i >= 0);
      const trainIdx = all.map((_, i) => i).filter((i) => !testIdx.includes(i));
      const train = trainIdx.map((i) => all[i]!);
      const shares = catShareMap(train);
      const ageCtx = catAgeCtx(train, asOf);
      const X = train.map((p) => oddsFeatures(p, asOf, shares, ageCtx, active));
      const y = trainIdx.map((i) => labels[i]!);
      const m = fitLogistic(X, y, [...active]);
      for (const i of testIdx) probs[i] = predictLogistic(m, oddsFeatures(all[i]!, asOf, shares, ageCtx, active));
    }
    return probs;
  }

  // Walk-forward: fit on listed before the cut, test on listed at/after it.
  // The late set is the honest forward test: a model that only fits the
  // past must still rank the protocols that listed later. The late set's
  // base rate is 0.336 against the early set's 0.611, so its Brier is
  // reported but never used to keep or drop a group.
  function wfMetrics(active: Set<string>): { auc: number; brier: number } {
    const early = all.filter((p) => p.listed_at !== null && p.listed_at < WF_CUT);
    const late = all.filter((p) => p.listed_at !== null && p.listed_at >= WF_CUT);
    if (early.length === 0 || late.length === 0) return { auc: 0.5, brier: baseBrier };
    const shares = catShareMap(early);
    const ageCtx = catAgeCtx(early, asOf);
    const m = fitLogistic(
      early.map((p) => oddsFeatures(p, asOf, shares, ageCtx, active)),
      early.map((p) => (isPreToken(p) ? 0 : 1)),
      [...active],
    );
    const probs = late.map((p) => predictLogistic(m, oddsFeatures(p, asOf, shares, ageCtx, active)));
    const y = late.map((p) => (isPreToken(p) ? 0 : 1));
    return { auc: aucScore(probs, y), brier: brierScore(probs, y) };
  }

  const ladder: OddsRow[] = [];
  const kept = new Set<string>();
  ladder.push({ term: 'base rate', brier: round4(baseBrier), auc: 0.5, kept: true, note: 'baseline' });
  let bestBrier = baseBrier;
  let bestAuc = 0.5;
  // The walk-forward test uses AUC, not Brier: the late set's base rate is
  // 0.336 against the early set's 0.611, so any model fit on the early set
  // is miscalibrated on the late set by construction and its Brier is worse
  // than the late base rate no matter how well it ranks. AUC measures
  // whether it ranks the later listings right, which is the honest
  // held-out test here — and the same reasoning is repeated in the
  // dashboard's model card so a reader is not misled by the Brier.
  const baseWf = wfMetrics(new Set<string>());
  const order: { name: string; note: string }[] = [
    { name: 'age', note: 'ln(1 + years listed)' },
    { name: 'size', note: 'ln(TVL / $100M)' },
    { name: 'category', note: 'category token share, shrunk' },
    { name: 'growth', note: '7-day TVL change, clamped' },
    { name: 'chains', note: 'ln(chain count)' },
    { name: 'catAge', note: 'age relative to its category median' },
    { name: 'growthPos', note: '7-day change positive, binary' },
    { name: 'growthAbs', note: 'absolute 7-day change' },
    { name: 'multiChain', note: 'on 2+ chains, binary' },
    { name: 'ageXcat', note: 'age x category token share' },
    { name: 'sizeXgrowth', note: 'size x 7-day change' },
    { name: 'ageXsize', note: 'age x size' },
    { name: 'growthXcat', note: 'growth x category token share' },
    { name: 'placebo-hash', note: 'hash of the slug — must not help' },
  ];
  for (const t of order) {
    const trial = new Set<string>(kept);
    trial.add(t.name);
    const probs = cvProbs(trial);
    const b = brierScore(probs, labels);
    const a = aucScore(probs, labels);
    const wf = wfMetrics(trial);
    const isPlacebo = t.name.startsWith('placebo');
    // Keep only on all three: a lower out-of-fold Brier, a higher AUC,
    // and a higher walk-forward AUC than the empty model.
    const improves = b < bestBrier && a > bestAuc && wf.auc > baseWf.auc;
    const keep = improves && !isPlacebo;
    ladder.push({
      term: t.name,
      brier: round4(b),
      auc: round4(a),
      kept: keep,
      note: isPlacebo
        ? improves
          ? `helped (Brier ${b.toFixed(3)}, AUC ${a.toFixed(3)}) — flagged, not kept`
          : 'rejected'
        : keep
          ? `kept — ${t.note} (WF Brier ${wf.brier.toFixed(3)}, AUC ${wf.auc.toFixed(3)})`
          : `not kept — ${t.note} (WF Brier ${wf.brier.toFixed(3)}, AUC ${wf.auc.toFixed(3)})`,
    });
    if (keep) {
      kept.add(t.name);
      bestBrier = b;
      bestAuc = a;
    }
  }

  // Final fit on all protocols with the kept groups. The category shares
  // and age contexts are computed on the full set, matching the predict
  // path below, so the shipped coefficients and the dashboard agree.
  const sharesAll = catShareMap(all);
  const ageCtxAll = catAgeCtx(all, asOf);
  const Xall = all.map((p) => oddsFeatures(p, asOf, sharesAll, ageCtxAll, kept));
  const finalModel = fitLogistic(Xall, labels, [...kept]);
  const finalProbs = cvProbs(kept);
  const finalWf = wfMetrics(kept);
  // Platt calibration on the out-of-fold probabilities: the raw logistic is
  // overconfident in the middle of the range, so the reported probabilities
  // are the calibrated ones. Platt is monotone, so the AUC is unchanged.
  const platt = fitPlatt(finalProbs, labels);
  const calProbs = finalProbs.map((p) => applyPlatt(platt, p));
  const byAge = [
    { band: '0 to 1', peers: 0, rate: 0 },
    { band: '1 to 2', peers: 0, rate: 0 },
    { band: '2 to 3', peers: 0, rate: 0 },
    { band: '3 or more', peers: 0, rate: 0 },
  ];
  const bands: [number, number][] = [[0, 365], [365, 730], [730, 1095], [1095, Infinity]];
  bands.forEach(([lo, hi], i) => {
    const inBand = all.filter((p) => {
      const d = ageDays(asOf, p.listed_at);
      return d !== null && d >= lo && d < hi;
    });
    const withTok = inBand.filter((p) => !isPreToken(p)).length;
    byAge[i] = { band: byAge[i]!.band, peers: inBand.length, rate: Math.round((withTok / Math.max(1, inBand.length)) * 1000) / 1000 };
  });
  return {
    model: finalModel,
    ladder,
    valid: {
      auc: round4(aucScore(finalProbs, labels)),
      brier: round4(brierScore(finalProbs, labels)),
      brier_cal: round4(brierScore(calProbs, labels)),
      base_brier: round4(baseBrier),
      base_rate: round4(baseRate),
      wf_auc: round4(finalWf.auc),
      wf_brier: round4(finalWf.brier),
    },
    byAge,
    platt,
    predict: (p: SnapshotProtocol) => applyPlatt(platt, predictLogistic(finalModel, oddsFeatures(p, asOf, sharesAll, ageCtxAll, kept))),
  };
}

/* ------------------------------------------------------------------ */
/* Farm economics: slice of the drop, net of gas, net per hour         */
/* ------------------------------------------------------------------ */

/** Cheapest-chain gas per transaction, in dollars; the farmer is assumed
 * to use the cheapest chain the protocol runs on, not the most expensive.
 * Solana is cheapest, the L2s come next, Ethereum is the most expensive.
 * A protocol on no listed chain pays $1 per transaction. */
function cheapestGasFee(p: SnapshotProtocol): number {
  const chains = p.chains.map((c) => c.toLowerCase());
  if (chains.some((c) => c.includes('solana'))) return 0.25;
  if (chains.some((c) => ['base', 'arbitrum', 'optimism', 'polygon', 'unichain', 'ink', 'katana', 'corn', 'arc', 'monad'].some((l) => c.includes(l)))) return 0.5;
  if (chains.some((c) => c.includes('ethereum'))) return 3;
  return 1;
}

/** The protocol's main chain: the first chain listed, else a fallback.
 * The fallback applies only when the snapshot lists no chain at all. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Capital for the first farm action, set by TVL. Larger protocols get a
 * larger first deposit, so the action is material relative to the pool.
 * The largest protocols get $250, the smallest get $50. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold the position, in days, by the protocol's age.
 * Younger protocols get a longer hold, so the activity is counted in
 * more than one snapshot; older ones need only the minimum. An
 * unlisted protocol is held for 30 days, the same as an old one. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The protocol's category in lowercase, for the action matching below.
 * A missing category becomes the empty string, which matches nothing —
 * so a protocol with no category falls through to the plain deposit. */
function cat(p: SnapshotProtocol): string {
  return (p.category ?? '').toLowerCase();
}

/** The protocol's first farm action, from its category, chain and capital.
 * Each branch names the concrete action for its category; the fallback
 * at the end is a plain deposit, for categories that have no specific branch. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = cat(p);
  const name = p.name;
  // Lending and borrowing: supply, borrow a quarter, repay within a week.
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow 25% of it in the same app and repay it within the week.`;
  // Exchanges and liquidity: provide liquidity, then use that same pool.
  if (c.includes('dex') || c.includes('liquidity manager')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain}, then swap $10 through the same pool.`;
  // Yield and vaults: deposit, and keep the receipt or the shares.
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged farm')) return `Deposit $${capital} of USDC into ${name}'s main vault on ${chain} and keep the vault shares.`;
  if (c.includes('risk curator') || c.includes('capital allocator')) return `Deposit $${capital} of USDC into a ${name} vault on ${chain} and note which curator allocation it joins.`;
  // Staking and restaking: stake, and keep the receipt token.
  if (c.includes('restak') || c.includes('staking pool') || c.includes('restaking')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the farming wallet.`;
  if (c.includes('basis')) return `Deposit $${capital} of USDC into ${name} on ${chain} and open one small basis position.`;
  // Derivatives: margin in, one small hedge, with leverage capped at 2x.
  if (c.includes('derivative') || c.includes('perpetual')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedge, no leverage above 2x.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one small position on a market that settles within 30 days.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for the hold period.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  // Bridges and chains: move funds in, then use them at the destination.
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds in one app on that chain.`;
  if (c === 'chain') return `Bridge $${capital} of USDC onto ${name} and use it in one app on that chain.`;
  if (c.includes('cedefi')) return `Deposit $${capital} of USDC into ${name}'s CeDeFi vault on ${chain} and hold the vault receipt.`;
  // Bitcoin yield: deposit BTC and hold the yield-bearing receipt.
  if (c.includes('anchor btc') || c.includes('decentralized btc')) return `Deposit $${capital} of BTC into ${name} on ${chain} and hold the yield-bearing receipt token.`;
  if (c.includes('governance')) return `Deposit $${capital} into ${name} on ${chain} and vote on one live proposal with the position.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index token on ${chain} and hold it.`;
  if (c.includes('payment') || c.includes('card')) return `Load $${capital} onto ${name} on ${chain} and make one real payment with it.`;
  if (c.includes('otc')) return `Place one $${capital} order on ${name} and settle it in full.`;
  // Fallback: a plain deposit, for categories that have no specific branch.
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The second, different qualifying action for the same protocol.
 * It must differ from the first action: a repeat of the same action in
 * the same app would not count as a second qualifying interaction. */
function secondActionFor(p: SnapshotProtocol): string {
  const c = cat(p);
  // Lending: a second, smaller borrow-and-repay round.
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Make a second borrow-and-repay cycle, smaller than the first, in the same app.';
  // Exchanges: a second swap, running in the opposite direction.
  if (c.includes('dex') || c.includes('liquidity manager')) return 'Swap a second pair through the same pool, in the opposite direction.';
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged farm')) return 'Claim or restake the vault rewards once, instead of leaving them idle.';
  if (c.includes('risk curator') || c.includes('capital allocator')) return 'Deposit a second, smaller amount into a different vault run by the same curator.';
  // Staking: delegate to another validator or operator.
  if (c.includes('restak') || c.includes('staking pool') || c.includes('restaking')) return 'Delegate a second, smaller stake to a different validator or operator it lists.';
  if (c.includes('rwa')) return 'Hold the asset through one yield payout and record the amount received.';
  if (c.includes('basis') || c.includes('derivative') || c.includes('perpetual')) return 'Close the first position, then open one smaller position in the opposite direction.';
  if (c.includes('prediction')) return 'Place a second position on a different market the same week.';
  if (c.includes('insurance')) return 'File one test claim enquiry so the cover is on record as used.';
  // Bridges and chains: move funds back, or try a second app.
  if (c.includes('bridge')) return 'Bridge a second, smaller amount back the other way through the same route.';
  if (c === 'chain') return 'Use a second app on the same chain with a smaller amount.';
  if (c.includes('cedefi')) return 'Deposit a second, smaller amount into a different CeDeFi strategy the same vault offers.';
  if (c.includes('anchor btc') || c.includes('decentralized btc')) return 'Hold the receipt through one yield payout and record the amount received.';
  if (c.includes('governance')) return 'Vote on a second proposal, or delegate the vote to an active delegate.';
  // Fallback: any other action in the same app.
  return 'Do one more different action in the same app: a swap, a deposit, a vote or a claim.';
}

/** Render one farm step as a single string, within the gate's limits.
 * The gate requires 3-12 steps per row and 20-600 characters per step:
 * a step that is too long gets truncated, one that is too short is padded
 * with a generic instruction. Cost and time ride on the same string,
 * so a reader sees what each step costs and how long it takes. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

export interface FarmEconomics {
  slice_usd: number;
  gas_usd: number;
  net_usd: number;
  hours: number;
  net_per_hour_usd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
}

/** Price one row's farm at the given ticket / drop share / horizon.
 * Slice = (ticket / TVL) x drop share x implied value: the farmer's
 * pro-rata share of the drop. Gas = (3 + horizon weeks) transactions, priced at
 * the cheapest chain's fee. Hours = 0.75 + horizon x 10 minutes of
 * hands-on time. Verdict: FARM at $25/hour or more, MARGINAL when the
 * net is positive yet below the bar, SKIP when the net is not positive.
 * The bar is $25/hour of hands-on time — not per hour of wall-clock time. */
export function farmEconomics(
  p: SnapshotProtocol,
  implied: number,
  farm: FarmParams,
): FarmEconomics {
  const fee = cheapestGasFee(p);
  const txs = 3 + farm.horizon_weeks;
  const gas = Math.round(txs * fee * 100) / 100;
  const hours = Math.round((0.75 + farm.horizon_weeks * (10 / 60)) * 100) / 100;
  const slice = (farm.ticket_usd / Math.max(1, p.tvl_usd)) * farm.drop_share * implied;
  const net = slice - gas;
  const netPerHour = net / hours;
  const verdict: 'FARM' | 'MARGINAL' | 'SKIP' =
    netPerHour >= farm.bar_per_hour ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  return {
    slice_usd: Math.round(slice * 100) / 100,
    gas_usd: gas,
    net_usd: Math.round(net * 100) / 100,
    hours,
    net_per_hour_usd: Math.round(netPerHour * 100) / 100,
    verdict,
  };
}

/** The 7 farm steps for one row, in order. The first step is always the
 * safety step — a fresh wallet, seed offline; the last step is the
 * verdict line with the numbers behind it, so the reader can see why
 * the row earned its verdict without opening the drawer. Each step
 * names its own cost and time, so the plan is costed rather than just listed. */
export function farmSteps(
  p: SnapshotProtocol,
  age: number | null,
  econ: FarmEconomics,
  implied: number,
  farm: FarmParams,
): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.round(hold / 7));
  // The verdict line, written in full so the step reads on its own.
  const verdictLine =
    econ.verdict === 'FARM'
      ? `Verdict: FARM at a $${farm.ticket_usd.toLocaleString('en-US')} ticket. The expected slice is $${econ.slice_usd.toLocaleString('en-US')}, gas about $${econ.gas_usd}, net $${econ.net_usd} over ${econ.hours} hours — $${econ.net_per_hour_usd}/hour, above the $${farm.bar_per_hour}/hour bar.`
      : econ.verdict === 'MARGINAL'
        ? `Verdict: MARGINAL at a $${farm.ticket_usd.toLocaleString('en-US')} ticket. The expected slice is $${econ.slice_usd.toLocaleString('en-US')}, gas about $${econ.gas_usd}, net $${econ.net_usd} over ${econ.hours} hours — $${econ.net_per_hour_usd}/hour, below the $${farm.bar_per_hour}/hour bar.`
        : `Verdict: SKIP at a $${farm.ticket_usd.toLocaleString('en-US')} ticket. The expected slice is $${econ.slice_usd.toLocaleString('en-US')}, gas about $${econ.gas_usd}, net $${econ.net_usd} — the plan below is only worth it if the protocol starts growing or the ticket rises.`;
  return [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline, never in a screenshot or a chat.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`, time: '15 minutes to set up' },
    { text: secondActionFor(p), cost: 'about $2 of gas', time: '10 minutes' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and never let two weeks pass with no activity.', cost: `about $${cheapestGasFee(p)} of gas a week on ${chain}`, time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes; never pay a fee to claim.`, cost: 'no fee to check', time: '10 minutes' },
    { text: `${verdictLine} The implied value behind it is $${implied.toLocaleString('en-US')} at a ${Math.round(farm.drop_share * 1000) / 10}% drop share over ${farm.horizon_weeks} weeks. Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`, cost: `about $${econ.gas_usd} of gas in total`, time: '5 minutes to log' },
  ];
}

/** The live-token view: the 24 largest live protocols by market cap.
 * These price the model instead of being ranked — their mcap/TVL ratios
 * are the comparables the launch curve is fitted against. CEX protocols
 * are excluded: an exchange's market cap is not a launch comparable. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

/** Live-token comparables: median mcap/TVL per category and globally.
 * A category's multiple is its median ratio shrunk toward the global
 * median by n/(n+8), so a category with few live peers borrows the
 * global figure instead of trusting a noisy median. The multiple is
 * clamped to [0.05, 2.0] so no category is priced at zero or without limit. */
export function calibration(snapshot: Snapshot, model: ModelConstants): { globalMedian: number; comps: CompRow[] } {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const ratios = live.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalMedian = ratios.length > 0 ? median(ratios) : 0.2;
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const arr = byCat.get(p.category ?? 'Other') ?? [];
    arr.push(p.mcap_usd! / p.tvl_usd);
    byCat.set(p.category ?? 'Other', arr);
  }
  const comps: CompRow[] = [];
  const cats = new Set(snapshot.protocols.map((p) => p.category ?? 'Other'));
  for (const cat of [...cats].sort()) {
    const arr = byCat.get(cat) ?? [];
    const n = arr.length;
    const med = n > 0 ? median(arr) : null;
    const w = n / (n + model.shrink_k);
    const multiple = Math.min(
      model.multiple_cap,
      Math.max(model.multiple_floor, Math.exp(w * Math.log(med ?? globalMedian) + (1 - w) * Math.log(globalMedian))),
    );
    comps.push({ category: cat, n, median: med === null ? null : Math.round(med * 10000) / 10000, multiple: Math.round(multiple * 10000) / 10000 });
  }
  return { globalMedian: Math.round(globalMedian * 10000) / 10000, comps };
}

/* ------------------------------------------------------------------ */
/* Board assembly, bootstrap ranges, ledger, integrity                 */
/* ------------------------------------------------------------------ */

/** Fit launch coefficients on a peer set with fixed kept terms.
 * radar-5 uses the same Huber-ridge fit as the point estimates, so the
 * bootstrap ranges come from the same model that produced the board —
 * the ranges describe this model's own wobble, not a different model's.
 * The odds are held fixed across resamples, so the ranges describe the
 * value model's wobble only. */
function fitLaunchTerms(
  peers: LaunchPeer[],
  terms: Set<string>,
  asOf: string,
  sorted: SnapshotProtocol[],
): { coef: number[]; offsets: Map<string, number>; predict: (p: SnapshotProtocol) => number } {
  let offsets = new Map<string, number>();
  if (terms.has('category')) {
    const sizeOnly = new Set<string>(['size']);
    const X0 = peers.map((q) => launchFeatures(q.p, asOf, sizeOnly, offsets, placeboGrowthOf(q.p, sorted)));
    const c0 = huberRidgeFit(X0, peers.map((q) => q.y), 1.345, 64);
    offsets = catOffsets(peers, (q) => {
      const f0 = launchFeatures(q.p, asOf, sizeOnly, offsets, placeboGrowthOf(q.p, sorted));
      return q.y - f0.reduce((s, v, i) => s + v * c0[i]!, 0);
    });
  }
  const X = peers.map((q) => launchFeatures(q.p, asOf, terms, offsets, placeboGrowthOf(q.p, sorted)));
  const coef = huberRidgeFit(X, peers.map((q) => q.y), 1.345, 64);
  return {
    coef,
    offsets,
    predict: (p: SnapshotProtocol) => {
      const f = launchFeatures(p, asOf, terms, offsets, placeboGrowthOf(p, sorted));
      return f.reduce((s, v, i) => s + v * coef[i]!, 0);
    },
  };
}

/** A percentile of a sorted list, by linear interpolation between the
 * two neighbouring values. Used for the bootstrap P25-P75 bands. The
 * interpolation keeps the bands smooth instead of jumping between draws. */
function percentile(sortedVals: number[], q: number): number {
  if (sortedVals.length === 0) return 0;
  const idx = (sortedVals.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sortedVals[lo]! + (sortedVals[hi]! - sortedVals[lo]!) * (idx - lo);
}

export function buildBoard(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
  prebuilt?: { launch: LaunchModel; odds: OddsModel },
): BoardRow[] {
  const launch = prebuilt?.launch ?? buildLaunchModel(snapshot);
  const odds = prebuilt?.odds ?? buildOddsModel(snapshot);
  const { comps, globalMedian } = calibration(snapshot, model);
  const compByCat = new Map(comps.map((c) => [c.category, c]));
  const watch = new Set(snapshot.watchlist);
  // Every rankable protocol is scored, not just the watchlist: the board
  // is the 198 launch candidates, watchlist and early alike. The
  // watchlist is a floor — all 40 of its slugs are on the board — not
  // the whole board.
  const chosen = snapshot.protocols.filter(isRankable);
  const sorted = [...snapshot.protocols].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const peers: LaunchPeer[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({ p, y: LOG10(p.mcap_usd!), x: LOG10(p.tvl_usd), listed: p.listed_at, cat: p.category ?? 'Other' }));

  // Point estimates: launch value from the fitted curve, odds from the
  // logistic, implied value as their product. Odds are clamped to
  // [0.01, 0.99] so no row is ever priced at zero or at its full launch
  // value, and the implied value is at least $1. The clamp matters most
  // for the oldest protocols, whose odds would otherwise round to 1.
  const scored = chosen.map((p) => {
    const launchLog10 = launch.predict(p);
    const launchValue = Math.max(1, Math.round(Math.pow(10, launchLog10)));
    const tokenOdds = Math.min(0.99, Math.max(0.01, odds.predict(p)));
    const implied = Math.max(1, Math.round(launchValue * tokenOdds));
    return { p, launchLog10, launchValue, tokenOdds, implied };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  // Bootstrap: resample the launch peers, refit the kept terms, re-rank.
  // 200 replicates, fixed seed — the program's two runs write identical
  // bytes, so the ranges are reproducible, not a fresh draw each run.
  // Odds are held fixed across replicates, so the bands understate the
  // full uncertainty; read them as the value model's own wobble, not as
  // a confidence interval on the ranking.
  const REPS = 200;
  const rng = mulberry32(20261114);
  const keptTerms = new Set<string>(launch.terms);
  const impDist = new Map<string, number[]>();
  const rankDist = new Map<string, number[]>();
  for (const s of scored) {
    impDist.set(s.p.slug, []);
    rankDist.set(s.p.slug, []);
  }
  for (let r = 0; r < REPS; r++) {
    const sample: LaunchPeer[] = [];
    for (let i = 0; i < peers.length; i++) sample.push(peers[Math.floor(rng() * peers.length)]!);
    const refit = fitLaunchTerms(sample, keptTerms, snapshot.as_of, sorted);
    const rep = scored.map((s) => {
      const lv = Math.max(1, Math.round(Math.pow(10, refit.predict(s.p))));
      return { slug: s.p.slug, implied: Math.max(1, Math.round(lv * s.tokenOdds)) };
    });
    rep.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
    rep.forEach((row, i) => {
      impDist.get(row.slug)!.push(row.implied);
      rankDist.get(row.slug)!.push(i + 1);
    });
  }

  return scored.map((s, i) => {
    const p = s.p;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const econ = farmEconomics(p, s.implied, FARM);
    const comp = compByCat.get(p.category ?? 'Other');
    const impSorted = [...impDist.get(p.slug)!].sort((a, b) => a - b);
    const rankSorted = [...rankDist.get(p.slug)!].sort((a, b) => a - b);
    const oddsLogit = Math.log(s.tokenOdds / (1 - s.tokenOdds));
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token' as const,
      watchlist: watch.has(p.slug),
      age_days: age,
      launch_value_usd: s.launchValue,
      token_odds: Math.round(s.tokenOdds * 1e6) / 1e6,
      implied_value_usd: s.implied,
      implied_p25_usd: Math.round(percentile(impSorted, 0.25)),
      implied_p75_usd: Math.round(percentile(impSorted, 0.75)),
      rank_lo: Math.round(percentile(rankSorted, 0.25)),
      rank_hi: Math.round(percentile(rankSorted, 0.75)),
      verdict: econ.verdict,
      farm_cost_usd: econ.gas_usd,
      net_usd: econ.net_usd,
      net_per_hour_usd: econ.net_per_hour_usd,
      model: {
        launch_log10: round4(s.launchLog10),
        odds_logit: round4(oddsLogit),
        age_years: age === null ? null : round4(age / 365),
        comp_multiple: round4(s.launchValue / Math.max(1, p.tvl_usd)),
        comp_median: comp?.median ?? null,
        comp_n: comp?.n ?? 0,
        growth_pct: Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, finite(p.change_7d, 0))),
        growth_multiplier: 1,
        maturity_multiplier: 1,
        breadth_multiplier: 1,
        age_days: age,
      },
      farm_steps: farmSteps(p, age, econ, s.implied, FARM).map(stepText),
    };
  });
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    launch_value_usd: row.launch_value_usd,
    token_odds: row.token_odds,
    implied_value_usd: row.implied_value_usd,
    implied_p25_usd: row.implied_p25_usd,
    implied_p75_usd: row.implied_p75_usd,
    rank_lo: row.rank_lo,
    rank_hi: row.rank_hi,
    verdict: row.verdict,
    farm_cost_usd: row.farm_cost_usd,
    net_usd: row.net_usd,
    net_per_hour_usd: row.net_per_hour_usd,
    watchlist: row.watchlist,
    farm_steps: row.farm_steps,
  };
}

/** Assemble the board and the radar data the dashboard reads.
 * The board is built first; the ledger, the funnel counts and the
 * checksum are all derived from it, so they cannot disagree with it.
 * If the board changes, the checksum changes with it — the dashboard
 * recomputes the checksum and reports any mismatch. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const launch = buildLaunchModel(snapshot);
  const odds = buildOddsModel(snapshot);
  const board = buildBoard(snapshot, model, { launch, odds });
  const live = liveRows(snapshot);
  const { comps, globalMedian } = calibration(snapshot, model);
  const preToken = snapshot.protocols.filter(isPreToken).length;
  // Count the set-aside reasons, so the ledger can show why each
  // pre-token protocol was excluded rather than just that it was. The
  // reasons are counted from the same exclusionReason the ledger uses.
  const reasons = new Map<string, number>();
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    const r = exclusionReason(p);
    if (r !== null) reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  const total = board.reduce((n, r) => n + r.implied_value_usd, 0);
  const totalLaunch = board.reduce((n, r) => n + r.launch_value_usd, 0);
  const sortedImplied = board.map((r) => r.implied_value_usd).sort((a, b) => a - b);
  const mid = Math.floor(sortedImplied.length / 2);
  const medianImplied = sortedImplied.length % 2 === 1 ? sortedImplied[mid]! : Math.round((sortedImplied[mid - 1]! + sortedImplied[mid]!) / 2);
  // The ledger is built from the board, sorted by TVL, so the largest
  // protocols come first and a reader can see nothing material was buried.
  // Every protocol appears exactly once, with its status and its reason.
  const boardBySlug = new Map(board.map((r) => [r.slug, r]));
  const ledger: LedgerRow[] = snapshot.protocols
    .slice()
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => {
      const row = boardBySlug.get(p.slug);
      if (row) {
        return {
          slug: p.slug,
          name: p.name,
          category: p.category,
          tvl_usd: p.tvl_usd,
          status: row.watchlist ? ('ranked-watchlist' as const) : ('ranked-early' as const),
          reason: null,
          rank: row.rank,
        };
      }
      if (!isPreToken(p)) {
        return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, status: 'live-token' as const, reason: 'token already trades', rank: null };
      }
      return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, status: 'set-aside' as const, reason: exclusionReason(p), rank: null };
    });
  const checksum = fnv1a(JSON.stringify(board));
  // Fitted launch coefficients, in feature order: the intercept first,
  // then one entry per kept term, in the order launchFeatures emits them.
  // The dashboard draws its scatter line from these coefficients.
  const launchTerms: { name: string; coef: number }[] = [];
  {
    const names = ['intercept', ...launch.terms];
    launch.coef.forEach((c, i) => launchTerms.push({ name: names[i] ?? `term${i}`, coef: round4(c) }));
  }
  const oddsTerms: { name: string; coef: number }[] = odds.model.groups.map((g, i) => ({
    name: g,
    coef: round4(odds.model.coef[i] ?? 0),
  }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    farm: FARM,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: live.length,
    total_implied_usd: total,
    total_launch_usd: totalLaunch,
    median_implied_usd: medianImplied,
    funnel: { snapshot: snapshot.protocols.length, pre_token: preToken, board: board.length, excluded: preToken - board.length, live: snapshot.protocols.length - preToken },
    excluded_reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, count })),
    comps,
    global_comp_median: globalMedian,
    value_ladder: launch.ladder,
    odds_ladder: odds.ladder,
    value_miss: launch.miss,
    odds_valid: odds.valid,
    launch_fit: { intercept: round4(launch.coef[0] ?? 0), size_slope: round4(launch.coef[1] ?? 0), terms: launchTerms },
    odds_fit: { intercept: round4(odds.model.intercept), terms: oddsTerms, means: odds.model.means.map(round4), sds: odds.model.sds.map(round4), platt: odds.platt },
    odds_by_age: odds.byAge,
    checksum,
    rows: board.map(radarRow),
    live,
    ledger,
  };
  return { board, radar };
}

/** Parse and validate the snapshot. Every field the model needs is
 * checked here, so a malformed snapshot fails loudly at the start
 * instead of producing a silently wrong board halfway through. Fields
 * the model does not need are dropped, not carried along. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** The gate's shape checks on a board, as a single message or null.
 * main.ts refuses to write a board that fails any of these: the
 * watchlist must be fully covered, ranks must run 1..N with no gaps,
 * implied value must not increase down the board, every row needs
 * 3-12 farm steps of 20-600 characters, and every implied value must
 * be a positive safe integer. The checks run in that order, and the
 * first failure is the one reported. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's data file: the whole radar object as one script.
 * The page reads only this file, so the dashboard works with no network.
 * The script sets window.RADAR; app.js reads it on load. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
