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
  97: 'Heavy Thunderstorm',
  99: 'Thunderstorm with Heavy Hail',
};

const CURRENT_FIELDS = 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m';
const DAILY_FIELDS = 'temperature_2m_min,temperature_2m_max,weather_code';

function weatherStatus(code) {
  return Number.isFinite(code) ? WEATHER_CODES[code] : undefined;
}

async function requestWeather({ lat, lon, units }, params) {
  const imperial = units === 'imperial';
  const query = new URLSearchParams({
    latitude: lat, longitude: lon,
    temperature_unit: imperial ? 'fahrenheit' : 'celsius',
    wind_speed_unit: imperial ? 'mph' : 'kmh',
    ...params,
  });
  const url = 'https://api.open-meteo.com/v1/forecast?' + query;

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

  return response.json();
}

export async function fetchData(config) {
  const { current } = await requestWeather(config, { current: CURRENT_FIELDS });
  const imperial = config.units === 'imperial';
  return {
    temperature: current?.temperature_2m ?? undefined,
    temperatureUnit: imperial ? '°F' : '°C',
    humidity: current?.relative_humidity_2m ?? undefined,
    status: weatherStatus(current?.weather_code),
    windSpeed: current?.wind_speed_10m ?? undefined,
    windSpeedUnit: imperial ? 'mph' : 'km/h',
    windDirection: current?.wind_direction_10m ?? undefined,
  };
}

export async function fetchForecast(config) {
  const { daily } = await requestWeather(config, { daily: DAILY_FIELDS, timezone: 'auto', forecast_days: '1' });
  return {
    temperatureUnit: config.units === 'imperial' ? '°F' : '°C',
    forecast: {
      low: daily?.temperature_2m_min?.[0] ?? undefined,
      high: daily?.temperature_2m_max?.[0] ?? undefined,
      status: weatherStatus(daily?.weather_code?.[0]),
    },
  };
}
