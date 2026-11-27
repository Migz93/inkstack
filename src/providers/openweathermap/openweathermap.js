// OpenWeatherMap Weather Provider

async function requestWeather(endpoint, { apiKey, lat, lon, units = 'metric' }) {
  const query = new URLSearchParams({ lat, lon, units, appid: apiKey });
  const url = 'https://api.openweathermap.org/data/2.5/' + endpoint + '?' + query;
  const response = await fetch(url, {
    headers: { 'User-Agent': 'InkStack/1.0' },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`OpenWeatherMap API error: ${response.status}`);
  return response.json();
}

export async function fetchData(config) {
  const data = await requestWeather('weather', config);
  const imperial = config.units === 'imperial';
  const speed = data.wind?.speed;

  return {
    temperature: data.main?.temp ?? undefined,
    temperatureUnit: imperial ? '°F' : '°C',
    humidity: data.main?.humidity ?? undefined,
    status: data.weather?.[0]?.main,
    windSpeed: Number.isFinite(speed) ? Math.round(speed * (imperial ? 1 : 3.6) * 10) / 10 : undefined,
    windSpeedUnit: imperial ? 'mph' : 'km/h',
    windDirection: data.wind?.deg ?? undefined,
  };
}

const CONDITION_PRIORITY = ['Thunderstorm', 'Snow', 'Rain', 'Drizzle'];

export async function fetchForecast(config) {
  const { list, city } = await requestWeather('forecast', config);
  const offset = city?.timezone;
  if (!Number.isFinite(offset) || !Array.isArray(list)) throw new Error('Invalid forecast response');
  const localDay = seconds => Math.floor((seconds + offset) / 86400);
  const now = Date.now() / 1000;
  const today = localDay(now);
  const samples = list.filter(sample => Number.isFinite(sample?.dt) && sample.dt >= now && localDay(sample.dt) === today);
  const temperatures = samples.map(sample => sample.main?.temp).filter(Number.isFinite);
  const conditions = samples.map(sample => sample.weather?.[0]?.main).filter(Boolean);
  const midday = samples.find(sample => ((sample.dt + offset) / 3600 % 24 + 24) % 24 >= 12);

  return {
    temperatureUnit: config.units === 'imperial' ? '°F' : '°C',
    forecast: {
      low: temperatures.length ? Math.min(...temperatures) : undefined,
      high: temperatures.length ? Math.max(...temperatures) : undefined,
      status: CONDITION_PRIORITY.find(condition => conditions.includes(condition)) ??
        midday?.weather?.[0]?.main ?? conditions[0],
    },
  };
}
