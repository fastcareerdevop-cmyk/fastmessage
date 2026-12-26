// @ts-expect-error the package has no types
import places from 'indian-cities-json';

const { cities } = places as { cities: Array<{ name: string }> };

const INDIA_STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

// Large places the package leaves out, and new names of cities it has under the old one.
const MORE_CITIES = [
  'Ambernath', 'Badlapur', 'Bhilai', 'Bidhannagar', 'Chhatrapati Sambhajinagar', 'Daman', 'Dombivli', 'Durgapur', 'Gangtok',
  'Ghaziabad', 'Greater Noida', 'Gurugram', 'Howrah', 'Hubli', 'Itanagar', 'Kalyan', 'Kavaratti', 'Kharghar', 'Leh',
  'Mira Bhayandar', 'Mira Road', 'Mysuru', 'Nalasopara', 'Navi Mumbai', 'Panvel', 'Pimpri-Chinchwad', 'Prayagraj',
  'Puducherry', 'Secunderabad', 'Silvassa', 'Ulhasnagar', 'Vasai', 'Virar',
];

const INDIA_CITIES = [...cities.map((c) => c.name.split(',')[0].trim()), ...MORE_CITIES];

const PLACES: Record<string, string[]> = { city: INDIA_CITIES, state: INDIA_STATES };

export const isPlace = (column: string) => column in PLACES;

// The places to pick from: the ones in the table first (inData of them), then the rest of India.
// Capital letters do not matter in the search, so MUMBAI and Mumbai are one choice.
export function placeChoices(column: string, inTable: string[]) {
  const all = PLACES[column];
  if (!all) return null;
  const spelling = new Map(all.map((name) => [name.toLowerCase(), name]));
  const used = new Map(inTable.map((name) => [name.toLowerCase(), spelling.get(name.toLowerCase()) ?? name]));
  const sort = (names: Iterable<string>) => [...names].sort((a, b) => a.localeCompare(b));
  const rest = [...spelling].filter(([key]) => !used.has(key)).map(([, name]) => name);
  return { values: [...sort(used.values()), ...sort(rest)], inData: used.size };
}
