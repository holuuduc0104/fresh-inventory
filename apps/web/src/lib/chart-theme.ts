export const CHART_COLORS = {
  history: "var(--ink)",
  p50: "var(--kale)",
  band: "var(--kale-soft)",
  grid: "var(--line)",
  axis: "var(--muted)",
  businessDate: "var(--muted)",
  paper: "var(--paper)",
} as const;

export const CHART_AXIS_TICK = {
  fill: CHART_COLORS.axis,
  fontSize: 12,
  fontFamily: "var(--font-app)",
} as const;

export const CHART_GRID_PROPS = {
  vertical: false,
  stroke: CHART_COLORS.grid,
  strokeOpacity: 0.55,
} as const;

export const CHART_LINE_STYLES = {
  history: {
    stroke: CHART_COLORS.history,
    strokeWidth: 1.5,
    dot: false,
    activeDot: { r: 3.5, fill: CHART_COLORS.history, stroke: CHART_COLORS.paper, strokeWidth: 1 },
    isAnimationActive: false,
  },
  p50: {
    stroke: CHART_COLORS.p50,
    strokeWidth: 2,
    dot: false,
    activeDot: { r: 4, fill: CHART_COLORS.p50, stroke: CHART_COLORS.paper, strokeWidth: 1.5 },
    isAnimationActive: false,
  },
  band: {
    fill: CHART_COLORS.band,
    stroke: "none",
    fillOpacity: 1,
    isAnimationActive: false,
  },
} as const;
