// Airports that `near` understands. Coordinates are the aerodrome reference
// points, rounded to four decimals. Add entries as needed.
export interface Airport {
  iata: string
  icao: string
  name: string
  city: string
  country: string
  lat: number
  lon: number
}

export const AIRPORTS: Airport[] = [
  { iata: "BOM", icao: "VABB", name: "Chhatrapati Shivaji Maharaj International", city: "Mumbai", country: "IN", lat: 19.0887, lon: 72.8679 },
  { iata: "DEL", icao: "VIDP", name: "Indira Gandhi International", city: "Delhi", country: "IN", lat: 28.5665, lon: 77.1031 },
  { iata: "BLR", icao: "VOBL", name: "Kempegowda International", city: "Bengaluru", country: "IN", lat: 13.1979, lon: 77.7063 },
  { iata: "MAA", icao: "VOMM", name: "Chennai International", city: "Chennai", country: "IN", lat: 12.9941, lon: 80.1709 },
  { iata: "HYD", icao: "VOHS", name: "Rajiv Gandhi International", city: "Hyderabad", country: "IN", lat: 17.2403, lon: 78.4294 },
  { iata: "CCU", icao: "VECC", name: "Netaji Subhas Chandra Bose International", city: "Kolkata", country: "IN", lat: 22.6547, lon: 88.4467 },
  { iata: "AMD", icao: "VAAH", name: "Sardar Vallabhbhai Patel International", city: "Ahmedabad", country: "IN", lat: 23.0772, lon: 72.6347 },
  { iata: "PNQ", icao: "VAPO", name: "Pune", city: "Pune", country: "IN", lat: 18.5821, lon: 73.9197 },
  { iata: "GOI", icao: "VOGO", name: "Dabolim", city: "Goa", country: "IN", lat: 15.3808, lon: 73.8314 },
  { iata: "COK", icao: "VOCI", name: "Cochin International", city: "Kochi", country: "IN", lat: 10.152, lon: 76.4019 },
  { iata: "DXB", icao: "OMDB", name: "Dubai International", city: "Dubai", country: "AE", lat: 25.2528, lon: 55.3644 },
  { iata: "DOH", icao: "OTHH", name: "Hamad International", city: "Doha", country: "QA", lat: 25.2731, lon: 51.6081 },
  { iata: "SIN", icao: "WSSS", name: "Changi", city: "Singapore", country: "SG", lat: 1.3502, lon: 103.9944 },
  { iata: "HKG", icao: "VHHH", name: "Hong Kong International", city: "Hong Kong", country: "HK", lat: 22.308, lon: 113.9185 },
  { iata: "NRT", icao: "RJAA", name: "Narita International", city: "Tokyo", country: "JP", lat: 35.772, lon: 140.3929 },
  { iata: "HND", icao: "RJTT", name: "Haneda", city: "Tokyo", country: "JP", lat: 35.5523, lon: 139.7798 },
  { iata: "ICN", icao: "RKSI", name: "Incheon International", city: "Seoul", country: "KR", lat: 37.4602, lon: 126.4407 },
  { iata: "PEK", icao: "ZBAA", name: "Beijing Capital International", city: "Beijing", country: "CN", lat: 40.0801, lon: 116.5846 },
  { iata: "SYD", icao: "YSSY", name: "Sydney Kingsford Smith", city: "Sydney", country: "AU", lat: -33.9399, lon: 151.1753 },
  { iata: "LHR", icao: "EGLL", name: "Heathrow", city: "London", country: "GB", lat: 51.47, lon: -0.4543 },
  { iata: "CDG", icao: "LFPG", name: "Charles de Gaulle", city: "Paris", country: "FR", lat: 49.0097, lon: 2.5479 },
  { iata: "FRA", icao: "EDDF", name: "Frankfurt", city: "Frankfurt", country: "DE", lat: 50.0379, lon: 8.5622 },
  { iata: "AMS", icao: "EHAM", name: "Schiphol", city: "Amsterdam", country: "NL", lat: 52.3105, lon: 4.7683 },
  { iata: "IST", icao: "LTFM", name: "Istanbul", city: "Istanbul", country: "TR", lat: 41.2753, lon: 28.7519 },
  { iata: "JFK", icao: "KJFK", name: "John F. Kennedy International", city: "New York", country: "US", lat: 40.6413, lon: -73.7781 },
  { iata: "LAX", icao: "KLAX", name: "Los Angeles International", city: "Los Angeles", country: "US", lat: 33.9416, lon: -118.4085 },
  { iata: "SFO", icao: "KSFO", name: "San Francisco International", city: "San Francisco", country: "US", lat: 37.6213, lon: -122.379 },
  { iata: "ORD", icao: "KORD", name: "O'Hare International", city: "Chicago", country: "US", lat: 41.9742, lon: -87.9073 },
  { iata: "ATL", icao: "KATL", name: "Hartsfield-Jackson Atlanta International", city: "Atlanta", country: "US", lat: 33.6407, lon: -84.4277 },
  { iata: "YYZ", icao: "CYYZ", name: "Toronto Pearson International", city: "Toronto", country: "CA", lat: 43.6777, lon: -79.6248 },
  { iata: "GRU", icao: "SBGR", name: "Guarulhos International", city: "Sao Paulo", country: "BR", lat: -23.4356, lon: -46.4731 },
  { iata: "JNB", icao: "FAOR", name: "O. R. Tambo International", city: "Johannesburg", country: "ZA", lat: -26.1392, lon: 28.246 },
]

export function findAirport(code: string): Airport | undefined {
  const c = code.trim().toUpperCase()
  return AIRPORTS.find(a => a.iata === c || a.icao === c)
}

// Great-circle distance in kilometres.
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLon = rad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(a))
}
