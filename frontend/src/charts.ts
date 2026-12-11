import type { AggregateMetric, TelemetryBucket } from "./api";
import { formatChartTimestamp, formatNumber } from "./formatting";

export interface SparklinePoint {
  readonly timestamp: string;
  readonly value: number;
}

const METRIC_PRESENTATION: Readonly<
  Record<AggregateMetric, { readonly label: string; readonly unit: string }>
> = {
  temperatureC: { label: "Temperatura", unit: "°C" },
  waterMl: { label: "Acqua", unit: "ml" },
  coffeeG: { label: "Caffè", unit: "g" },
  espressosBrewed: { label: "Espressi", unit: "espressi" },
};

function escapeMarkup(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function coordinate(value: number): string {
  return value.toFixed(2);
}

function emptyChart(label: string, message: string): string {
  return `<svg class="chart" viewBox="0 0 760 220" role="img" aria-label="${escapeMarkup(label)}"><title>${escapeMarkup(label)}</title><text class="chart-empty" x="380" y="110" text-anchor="middle">${escapeMarkup(message)}</text></svg>`;
}

export function sparkline(points: readonly SparklinePoint[]): string {
  const validPoints = points
    .flatMap((point) => {
      const time = Date.parse(point.timestamp);
      return Number.isFinite(time) && Number.isFinite(point.value)
        ? [{ time, value: point.value }]
        : [];
    })
    .sort((left, right) => left.time - right.time);

  const first = validPoints[0];
  const last = validPoints.at(-1);
  if (first === undefined || last === undefined) {
    return emptyChart("Andamento temperatura", "Nessuna temperatura disponibile");
  }

  const width = 760;
  const height = 220;
  const margin = { top: 22, right: 24, bottom: 42, left: 64 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const values = validPoints.map((point) => point.value);
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const summary = `Temperatura: ${validPoints.length} punti, da ${formatNumber(minimum)} a ${formatNumber(maximum)} °C`;
  const rangeDescription = `Intervallo dati: da ${formatNumber(minimum)} a ${formatNumber(maximum)} °C.`;
  const padding =
    minimum === maximum
      ? Math.max(Math.abs(minimum) * 0.05, 1)
      : (maximum - minimum) * 0.1;
  const domainMinimum = minimum - padding;
  const domainMaximum = maximum + padding;
  const timeSpan = last.time - first.time;

  const x = (time: number): number =>
    timeSpan === 0
      ? margin.left + plotWidth / 2
      : margin.left + ((time - first.time) / timeSpan) * plotWidth;
  const y = (value: number): number =>
    margin.top +
    ((domainMaximum - value) / (domainMaximum - domainMinimum)) * plotHeight;

  const path = validPoints
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${coordinate(x(point.time))} ${coordinate(y(point.value))}`,
    )
    .join(" ");
  const pointMarkup = validPoints
    .map(
      (point) =>
        `<circle class="sparkline-point" cx="${coordinate(x(point.time))}" cy="${coordinate(y(point.value))}" r="2.5"><title>${escapeMarkup(formatChartTimestamp(new Date(point.time).toISOString()))}: ${escapeMarkup(formatNumber(point.value))} °C</title></circle>`,
    )
    .join("");

  const tickValues = minimum === maximum ? [minimum] : [maximum, minimum];
  const ticks = tickValues
    .map((value) => {
      const tickY = y(value);
      return `<line class="chart-grid" x1="${margin.left}" y1="${coordinate(tickY)}" x2="${width - margin.right}" y2="${coordinate(tickY)}"></line><text class="chart-label" x="${margin.left - 10}" y="${coordinate(tickY)}" text-anchor="end" dominant-baseline="middle">${escapeMarkup(formatNumber(value))} °C</text>`;
    })
    .join("");

  const firstLabel = formatChartTimestamp(new Date(first.time).toISOString());
  const lastLabel = formatChartTimestamp(new Date(last.time).toISOString());
  const timeLabels =
    validPoints.length === 1
      ? `<text class="chart-label" x="${coordinate(x(first.time))}" y="${height - 12}" text-anchor="middle">${escapeMarkup(firstLabel)}</text>`
      : `<text class="chart-label" x="${margin.left}" y="${height - 12}" text-anchor="start">${escapeMarkup(firstLabel)}</text><text class="chart-label" x="${width - margin.right}" y="${height - 12}" text-anchor="end">${escapeMarkup(lastLabel)}</text>`;

  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeMarkup(summary)}" aria-describedby="sparkline-range"><title>${escapeMarkup(summary)}</title><desc id="sparkline-range">${escapeMarkup(rangeDescription)}</desc>${ticks}<line class="chart-axis" x1="${margin.left}" y1="${height - margin.bottom}" x2="${width - margin.right}" y2="${height - margin.bottom}"></line><path class="sparkline-path" d="${path}"></path>${pointMarkup}${timeLabels}</svg>`;
}

export function bucketBars(
  buckets: readonly TelemetryBucket[],
  metric: AggregateMetric,
): string {
  const data = buckets.flatMap((bucket) => {
    const statistics = bucket[metric];
    if (
      statistics === undefined ||
      !Number.isFinite(statistics.avg) ||
      !Number.isFinite(statistics.min) ||
      !Number.isFinite(statistics.max)
    ) {
      return [];
    }
    return [{ bucket, statistics }];
  });

  if (data.length === 0) {
    return emptyChart(
      `Aggregazione ${metric}`,
      "Nessun bucket contiene la metrica selezionata",
    );
  }

  const presentation = METRIC_PRESENTATION[metric];
  const dataMinimum = Math.min(...data.map((entry) => entry.statistics.min));
  const dataMaximum = Math.max(...data.map((entry) => entry.statistics.max));
  const summary = `${presentation.label}: ${data.length} bucket, da ${formatNumber(dataMinimum)} a ${formatNumber(dataMaximum)} ${presentation.unit}`;
  const rangeDescription = `Intervallo dati: da ${formatNumber(dataMinimum)} a ${formatNumber(dataMaximum)} ${presentation.unit}.`;

  const width = 960;
  const height = 320;
  const margin = { top: 24, right: 24, bottom: 88, left: 104 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const plotBottom = height - margin.bottom;
  let domainMinimum = Math.min(
    0,
    ...data.map((entry) => entry.statistics.min),
  );
  let domainMaximum = Math.max(
    0,
    ...data.map((entry) => entry.statistics.max),
  );

  if (domainMinimum === domainMaximum) {
    domainMaximum = 1;
  } else {
    const padding = (domainMaximum - domainMinimum) * 0.08;
    if (domainMinimum < 0) {
      domainMinimum -= padding;
    }
    if (domainMaximum > 0) {
      domainMaximum += padding;
    }
  }

  const x = (index: number): number =>
    margin.left + (index + 0.5) * (plotWidth / data.length);
  const y = (value: number): number =>
    margin.top +
    ((domainMaximum - value) / (domainMaximum - domainMinimum)) * plotHeight;
  const slotWidth = plotWidth / data.length;
  const barWidth = Math.max(1, Math.min(48, slotWidth * 0.56));
  const capWidth = Math.min(barWidth, 18);
  const zeroY = y(0);

  const bars = data
    .map((entry, index) => {
      const centerX = x(index);
      const averageY = y(entry.statistics.avg);
      const minimumY = y(entry.statistics.min);
      const maximumY = y(entry.statistics.max);
      const rectangleY = Math.min(averageY, zeroY);
      const rectangleHeight = Math.abs(zeroY - averageY);
      const title = `${entry.bucket.bucketStart} — count: ${entry.bucket.count}; avg: ${formatNumber(entry.statistics.avg)}; min: ${formatNumber(entry.statistics.min)}; max: ${formatNumber(entry.statistics.max)}`;
      return `<g><title>${escapeMarkup(title)}</title><line class="chart-whisker" x1="${coordinate(centerX)}" y1="${coordinate(maximumY)}" x2="${coordinate(centerX)}" y2="${coordinate(minimumY)}"></line><line class="chart-whisker" x1="${coordinate(centerX - capWidth / 2)}" y1="${coordinate(maximumY)}" x2="${coordinate(centerX + capWidth / 2)}" y2="${coordinate(maximumY)}"></line><line class="chart-whisker" x1="${coordinate(centerX - capWidth / 2)}" y1="${coordinate(minimumY)}" x2="${coordinate(centerX + capWidth / 2)}" y2="${coordinate(minimumY)}"></line><rect class="chart-bar" x="${coordinate(centerX - barWidth / 2)}" y="${coordinate(rectangleY)}" width="${coordinate(barWidth)}" height="${coordinate(rectangleHeight)}" rx="2"></rect></g>`;
    })
    .join("");

  const labelEvery = Math.max(1, Math.ceil(data.length / 6));
  const labels = data
    .map((entry, index) => {
      if (index % labelEvery !== 0 && index !== data.length - 1) {
        return "";
      }
      const labelX = x(index);
      const labelY = plotBottom + 28;
      return `<text class="chart-label" x="${coordinate(labelX)}" y="${labelY}" text-anchor="end" transform="rotate(-35 ${coordinate(labelX)} ${labelY})">${escapeMarkup(formatChartTimestamp(entry.bucket.bucketStart))}</text>`;
    })
    .join("");

  const grid = [domainMaximum, domainMinimum]
    .map((value) => {
      const gridY = y(value);
      return `<line class="chart-grid" x1="${margin.left}" y1="${coordinate(gridY)}" x2="${width - margin.right}" y2="${coordinate(gridY)}"></line><text class="chart-label" x="${margin.left - 10}" y="${coordinate(gridY)}" text-anchor="end" dominant-baseline="middle">${escapeMarkup(formatNumber(value))} ${escapeMarkup(presentation.unit)}</text>`;
    })
    .join("");

  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeMarkup(summary)}" aria-describedby="aggregate-range"><title>${escapeMarkup(summary)}: barre avg e whiskers min/max</title><desc id="aggregate-range">${escapeMarkup(rangeDescription)}</desc>${grid}<line class="chart-axis" x1="${margin.left}" y1="${plotBottom}" x2="${width - margin.right}" y2="${plotBottom}"></line><line class="chart-zero" x1="${margin.left}" y1="${coordinate(zeroY)}" x2="${width - margin.right}" y2="${coordinate(zeroY)}"></line>${bars}${labels}</svg>`;
}
