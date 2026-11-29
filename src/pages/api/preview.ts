import type { APIRoute } from 'astro';
import { z } from 'zod';

const previewSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  location: z.string().trim().min(1).max(100).default('Zurich'),
});

const samplePreviews: Record<string, { label: string; steps: string[] }> = {
  'cozy-sunday-weather-dj': {
    label: 'Weather-matched playlist preview',
    steps: ['Read today’s weather', 'Choose a 10-track mood', 'Preview a cozy playlist'],
  },
  'midday-weather-desk': {
    label: 'Midday planning preview',
    steps: ['Read the next six hours', 'Build a comfort and focus plan', 'Offer a local-note draft'],
  },
  '8-am-reality-check': {
    label: 'Morning briefing preview',
    steps: ['Read today’s forecast', 'Review your authorized calendar', 'Show top three priorities'],
  },
  'pocket-dungeon-master': {
    label: 'Tiny adventure preview',
    steps: ['Choose a mysterious room', 'Roll a local die', 'Present one meaningful choice'],
  },
  'tiny-garden-planner': {
    label: 'Container garden preview',
    steps: ['Read local weather', 'Choose a small plant set', 'Draft a care routine'],
  },
};

export const POST: APIRoute = async ({ request }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: 'Invalid preview request' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const preview = samplePreviews[parsed.data.id];
  if (!preview) {
    return new Response(JSON.stringify({ error: 'Preview unavailable for this Potion' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }

  let weather: { location: string; temperature: number | null; conditions: string } = {
    location: parsed.data.location,
    temperature: null,
    conditions: 'Live weather unavailable',
  };

  if (['cozy-sunday-weather-dj', 'midday-weather-desk', 'tiny-garden-planner'].includes(parsed.data.id)) {
    try {
      const geoResponse = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(parsed.data.location)}&count=1&language=en&format=json`, { signal: AbortSignal.timeout(8000) });
      if (geoResponse.ok) {
        const geo = await geoResponse.json() as { results?: Array<{ latitude: number; longitude: number; timezone?: string }> };
        const place = geo.results?.[0];
        if (place) {
          const weatherResponse = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,weather_code&timezone=auto`, { signal: AbortSignal.timeout(8000) });
          if (weatherResponse.ok) {
            const data = await weatherResponse.json() as { current?: { temperature_2m?: number; weather_code?: number } };
            const code = data.current?.weather_code ?? 0;
            const conditions = code === 0 ? 'Clear' : code <= 3 ? 'Cloudy' : code >= 45 && code < 49 ? 'Foggy' : code >= 51 && code < 67 ? 'Drizzly' : code >= 71 && code < 86 ? 'Snowy or wintry' : 'Variable';
            weather = { location: parsed.data.location, temperature: data.current?.temperature_2m ?? null, conditions };
          }
        }
      }
    } catch {
      // A preview remains useful even when public weather is temporarily unavailable.
    }
  }

  const result = parsed.data.id === 'cozy-sunday-weather-dj'
    ? { title: 'Rainy radio? No — we found a cozy set.', summary: weather.temperature === null ? 'Taste sample: an intimate evening playlist matched to the local sky.' : `At ${weather.temperature}°C with ${weather.conditions.toLowerCase()} skies in ${weather.location}, a cozy playlist could open with warm jazz, soft indie, and low-fi beats.`, tracks: ['Warm jazz opener', 'Soft indie interlude', 'Low-fi Sunday closer'] }
    : parsed.data.id === 'midday-weather-desk'
      ? { title: 'Midday plan preview', summary: weather.temperature === null ? 'A practical 6-hour plan based on your local day.' : `In ${weather.location}, ${weather.temperature}°C and ${weather.conditions.toLowerCase()} conditions suggest a flexible 6-hour plan: hydrate, plan the next focus block, and keep a light layer nearby.`, tracks: [] }
    : parsed.data.id === 'pocket-dungeon-master'
      ? { title: 'The Candlelit Door', summary: 'A rolled 17 opens the smallest, safest door. Behind it: a desk, a map, and one very judgmental teacup.', tracks: [] }
    : parsed.data.id === '8-am-reality-check'
      ? { title: 'Three things for 8 AM', summary: '1. Check the first meeting. 2. Confirm the weather-sensitive task. 3. Protect one 30-minute focus block.', tracks: [] }
    : { title: 'A small garden plan', summary: weather.temperature === null ? 'Start with herbs suited to your light and container size.' : `At ${weather.location}, begin with 2–3 kitchen herbs and match watering to ${weather.conditions.toLowerCase()} weather.`, tracks: [] };

  return new Response(JSON.stringify({ demo: true, id: parsed.data.id, weather, preview, result }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};
