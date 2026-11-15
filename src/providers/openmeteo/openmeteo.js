// Open-Meteo Weather Provider
// Returns normalized WeatherData

const WEATHER_CODES = {
  0: 'Clear',
  1: 'Mainly Clear',
  2: 'Partly Cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime Fog',
  51: 'Light Drizzle',
  53: 'Drizzle',
  55: 'Heavy Drizzle',
  56: 'Freezing Drizzle',
  57: 'Heavy Freezing Drizzle',
  61: 'Light Rain',
  63: 'Rain',
  65: 'Heavy Rain',
  66: 'Freezing Rain',
  67: 'Heavy Freezing Rain',
  71: 'Light Snow',
  73: 'Snow',
  75: 'Heavy Snow',
  77: 'Snow Grains',
  80: 'Light Showers',
  81: 'Showers',
  82: 'Heavy Showers',
  85: 'Light Snow Showers',
  86: 'Snow Showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with Hail',
  99: 'Heavy Thunderstorm',
};

export async function fetchData(config) {
  const { lat, lon, units } = config;

  const temperatureUnit = units === 'imperial' ? 'fahrenheit' : 'celsius';
  const windSpeedUnit = units === 'imperial' ? 'mph' : 'kmh';

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m&temperature_unit=${temperatureUnit}&wind_speed_unit=${windSpeedUnit}`;

  const retryDelays = [2000, 5000];
  let response;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      response = await fetch(url, {
        headers: { 'User-Agent': 'InkStack/1.0' },
        signal: AbortSignal.timeout(30000),
      });
    } catch (err) {
      if (attempt === retryDelays.length) {
        throw err;
      }

      const delay = retryDelays[attempt];
      console.warn(`Open-Meteo request failed; retrying in ${delay / 1000}s`);
      await new Promise(resolve => setTimeout(resolve, delay));
      continue;
    }

    if (response.ok) {
      break;
    }

    const isTransient = response.status === 429 || response.status >= 500;
    if (!isTransient || attempt === retryDelays.length) {
      throw new Error(`Open-Meteo API error: ${response.status}`);
    }

    const delay = retryDelays[attempt];
    console.warn(`Open-Meteo API returned ${response.status}; retrying in ${delay / 1000}s`);
    await new Promise(resolve => setTimeout(resolve, delay));
  }

  const data = await response.json();
  const current = data.current;

  return {
    temperature: current.temperature_2m,
    humidity: current.relative_humidity_2m,
    status: WEATHER_CODES[current.weather_code] || 'Unknown',
    windSpeed: current.wind_speed_10m,
    windDirection: current.wind_direction_10m,
  };
}
