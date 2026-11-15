// OpenWeatherMap Weather Provider
// Returns normalized WeatherData

export async function fetchData(config) {
  const { apiKey, lat, lon, units = 'metric' } = config;

  const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&units=${units}&appid=${apiKey}`;

  const response = await fetch(url, {
    headers: { 'User-Agent': 'InkStack/1.0' },
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`OpenWeatherMap API error: ${response.status}`);
  }

  const data = await response.json();

  // Wind speed from OWM is in m/s for metric, need to convert to km/h
  let windSpeed = data.wind?.speed || 0;
  if (units === 'metric') {
    windSpeed = windSpeed * 3.6; // m/s to km/h
  }

  return {
    temperature: data.main?.temp || 0,
    humidity: data.main?.humidity || 0,
    status: data.weather?.[0]?.main || 'Unknown',
    windSpeed: Math.round(windSpeed * 10) / 10,
    windDirection: data.wind?.deg || 0,
  };
}
