export interface Location {
  localityName: string;
  placeName: string;
  country?: string;
  administrativeArea?: string;
  longitude?: number;
  latitude?: number;
}

export interface Weather {
  temperatureCelsius: number;
  conditionsDescription: string;
  weatherCode: string;
  windSpeedKPH: number;
  relativeHumidity: number;
  sunriseDate: string;
  sunsetDate: string;
}

export interface DiaryEntry {
  uuid: string;
  creationDate: string;
  text: string;
  location?: Location;
  weather?: Weather;
  starred?: boolean;
  isPinned?: boolean;
  timeZone?: string;
  creationDevice?: string;
  modifiedDate?: string;
}

export interface DiaryData {
  metadata: { version: string };
  entries: DiaryEntry[];
}

export interface Player {
  x: number;
  y: number;
  size: number;
  speed: number;
  color: string;
  dir?: 'left' | 'right';
}

export interface InteractiveObject {
  id: string;
  x: number;
  y: number;
  size: number;
  data: DiaryEntry;
}

export type GameState = 'walking' | 'interacting';
