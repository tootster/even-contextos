import type { WeatherPayload } from '@contextos/core';

export interface WeatherFeedSnapshot {
  payload: WeatherPayload;
  uvIndex: number | null;
  sunsetInMin: number | null;
  precipProbNextHrPct: number | null;
  fetchedAtMs: number;
  lat: number;
  lon: number;
}

function wmoCodeToCondition(code: number): string {
  if (code === 0) return 'Clear';
  if (code <= 3) return 'Cloudy';
  if (code <= 48) return 'Fog';
  if (code <= 57) return 'Drizzle';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Showers';
  if (code >= 95) return 'Storm';
  return 'Cloudy';
}

/**
 * Zero-API-key live weather & short-range precipitation feed via Open-Meteo.
 * Works globally for any user as soon as phone GPS or configured lat/lon is available.
 */
export class OpenMeteoWeatherFeed {
  private cached: WeatherFeedSnapshot | null = null;
  private inFlight = false;
  private readonly minRefreshMs = 10 * 60_000;

  getLatest(): WeatherFeedSnapshot | null {
    return this.cached;
  }

  async refreshIfStale(lat: number, lon: number, nowMs = Date.now(), force = false): Promise<WeatherFeedSnapshot | null> {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return this.cached;
    const movedFar =
      this.cached !== null &&
      (Math.abs(this.cached.lat - lat) > 0.05 || Math.abs(this.cached.lon - lon) > 0.05);
    if (!force && !movedFar && this.cached && nowMs - this.cached.fetchedAtMs < this.minRefreshMs) {
      return this.cached;
    }
    if (this.inFlight) return this.cached;

    this.inFlight = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
        `&current=temperature_2m,weather_code,precipitation,uv_index&minutely_15=precipitation&forecast_minutely_15=8&hourly=precipitation_probability&forecast_hours=3&daily=sunset&forecast_days=1&timezone=auto`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return this.cached;
      const data = (await res.json()) as {
        current?: { temperature_2m?: number; weather_code?: number; precipitation?: number; uv_index?: number };
        minutely_15?: { precipitation?: number[] };
        hourly?: { precipitation_probability?: number[] };
        daily?: { sunset?: string[] };
      };
      const tempC = typeof data.current?.temperature_2m === 'number' ? data.current.temperature_2m : 20;
      const code = typeof data.current?.weather_code === 'number' ? data.current.weather_code : 0;
      const currentPrecip = typeof data.current?.precipitation === 'number' ? data.current.precipitation : 0;
      const uvIndex = typeof data.current?.uv_index === 'number' ? Number(data.current.uv_index.toFixed(1)) : null;
      let sunsetInMin: number | null = null;
      const sunsetStr = data.daily?.sunset?.[0];
      if (typeof sunsetStr === 'string') {
        const sunsetMs = Date.parse(sunsetStr);
        if (Number.isFinite(sunsetMs)) {
          sunsetInMin = Math.round((sunsetMs - nowMs) / 60_000);
        }
      }
      const m15 = Array.isArray(data.minutely_15?.precipitation) ? data.minutely_15.precipitation : [];
      const hProb = Array.isArray(data.hourly?.precipitation_probability) ? data.hourly.precipitation_probability : [];
      const precipProbNextHrPct =
        hProb.length > 0 ? Math.max(...hProb.slice(0, 2).filter((v): v is number => typeof v === 'number')) : null;
      const next15Mm = typeof m15[0] === 'number' ? m15[0] * 4 : currentPrecip; // 15-min mm -> mm/hr
      const next30Mm = typeof m15[1] === 'number' ? m15[1] * 4 : next15Mm;

      let rainStartsInMin: number | null = null;
      if (currentPrecip < 0.2) {
        for (let i = 0; i < Math.min(4, m15.length); i++) {
          if ((m15[i] ?? 0) >= 0.1) {
            rainStartsInMin = (i + 1) * 15;
            break;
          }
        }
        if (rainStartsInMin === null && precipProbNextHrPct !== null && precipProbNextHrPct >= 55) {
          rainStartsInMin = 45;
        }
      }

      const payload: WeatherPayload = {
        tempC: Number(tempC.toFixed(1)),
        condition: wmoCodeToCondition(code),
        precipMmPerHr: Number(currentPrecip.toFixed(2)),
        precipNext15mMmPerHr: Number(Math.max(next15Mm, currentPrecip).toFixed(2)),
        precipDeltaMmPerHr: Number(Math.max(0, next30Mm - currentPrecip).toFixed(2)),
        rainStartsInMin,
      };
      this.cached = { payload, uvIndex, sunsetInMin, precipProbNextHrPct, fetchedAtMs: nowMs, lat, lon };
      return this.cached;
    } catch {
      return this.cached;
    } finally {
      clearTimeout(timer);
      this.inFlight = false;
    }
  }
}
