/** What the text over / under the arrow means, so the views can draw it (burner, battery, lamp, gauge, catalyst). */
export interface Conditions {
  heat: boolean;
  /** Temperature in °C when written (e.g. "450°C"). */
  temp: number | null;
  pressure: string | null;
  light: boolean;
  electric: boolean;
  spark: boolean;
  catalysts: string[];
  /** Everything as written, for captions. */
  text: string;
}

export function readConditions(above: string, below: string): Conditions {
  const c: Conditions = { heat: false, temp: null, pressure: null, light: false, electric: false, spark: false, catalysts: [], text: '' };
  const parts = `${above},${below}`.split(/[,،;]+/).map((x) => x.trim()).filter(Boolean);
  c.text = parts.join(' ، ');
  for (const p of parts) {
    const deg = p.match(/(-?\d+(?:\.\d+)?)\s*°?\s*[cC]?\b/);
    if (/°|درجة/.test(p) && deg) {
      c.temp = +deg[1];
      c.heat = c.heat || c.temp > 40;
    } else if (/Δ|حرار|تسخين|سخن|لهب|heat/i.test(p)) c.heat = true;
    else if (/atm|ضغط|bar|kpa/i.test(p)) c.pressure = p;
    else if (/شرار/.test(p)) c.spark = true;
    else if (/كهرب|تيار|تحليل/.test(p)) c.electric = true;
    else if (/ضوء|uv|شمس|أشعة|اشعة|hν|hv/i.test(p)) c.light = true;
    else if (/[A-Z]/.test(p)) c.catalysts.push(p);
  }
  return c;
}
