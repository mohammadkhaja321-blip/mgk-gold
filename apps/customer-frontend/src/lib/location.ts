import { customerApi } from "@/lib/api";

export type LocationStage =
  | "idle"
  | "requesting_permission"
  | "detecting_gps"
  | "detecting_network"
  | "resolving_address"
  | "detecting_ip"
  | "success"
  | "approximate"
  | "error";

export type NearbyPlaceOption = {
  name: string;
  kind: string;
  street?: string;
};

export type DetectedAddressResult = {
  provider: string;
  provider_note?: string;
  approximate: boolean;
  accuracyMeters?: number;
  coordinates?: { lat: number; lng: number };
  house_number: string;
  building: string;
  road: string;
  neighbourhood: string;
  landmark: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  pincode_options?: string[];
  country: string;
  country_code: string;
  address_line1: string;
  address_line2: string;
  formatted_address: string;
  nearby_places?: NearbyPlaceOption[];
  warnings: string[];
};

export type PincodeCheckResult = {
  valid: boolean;
  pincode: string;
  district?: string;
  state?: string;
  post_offices: string[];
};

function getPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(Object.assign(new Error("Geolocation unavailable"), { code: 2 }));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

export async function reverseGeocodeCoords(lat: number, lng: number): Promise<DetectedAddressResult> {
  return customerApi<DetectedAddressResult>(
    `/api/location/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
  );
}

export async function verifyIndianPincode(code: string): Promise<PincodeCheckResult | null> {
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 6) return null;
  try {
    return await customerApi<PincodeCheckResult>(`/api/location/pincode?code=${digits}`);
  } catch {
    return null;
  }
}

/**
 * 4-Layer Smart Checkout Location Detection:
 *  1. High-accuracy GPS via browser Geolocation API
 *  2. Network/Wi-Fi positioning fallback (enableHighAccuracy: false)
 *  3. IP-based approximate geolocation fallback (NEVER pretends to be a street address)
 *  4. Clean error so customer always retains manual entry
 */
export async function detectDeliveryAddress(
  onStage?: (stage: LocationStage) => void
): Promise<DetectedAddressResult> {
  let coords: GeolocationCoordinates | null = null;
  let denialReason = "";

  if (typeof navigator !== "undefined" && navigator.geolocation) {
    onStage?.("requesting_permission");
    try {
      onStage?.("detecting_gps");
      const pos = await getPosition({
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      });
      coords = pos.coords;
    } catch (err) {
      const code = (err as GeolocationPositionError | undefined)?.code;
      if (code === 1) {
        denialReason = "GPS permission was denied.";
      } else {
        try {
          onStage?.("detecting_network");
          const netPos = await getPosition({
            enableHighAccuracy: false,
            timeout: 8000,
            maximumAge: 30000,
          });
          coords = netPos.coords;
        } catch (netErr) {
          const netCode = (netErr as GeolocationPositionError | undefined)?.code;
          if (netCode === 1) denialReason = "Location permission was denied.";
          else if (netCode === 3) denialReason = "GPS/network location timed out.";
          else denialReason = "GPS/network location is unavailable.";
        }
      }
    }
  } else {
    denialReason = "Your browser does not support GPS geolocation.";
  }

  if (coords) {
    onStage?.("resolving_address");
    const geo = await reverseGeocodeCoords(coords.latitude, coords.longitude);
    const accuracyMeters = Math.round(coords.accuracy || 0);
    // Do not claim an exact doorstep address when GPS accuracy is > 35m (e.g. ~59m)
    const isImprecise = accuracyMeters > 35;
    const extraWarnings = isImprecise
      ? [
          `GPS accuracy is approximate (~${accuracyMeters} m). Drag the map pin directly onto your building for a more accurate street address.`,
        ]
      : [];
    onStage?.(isImprecise ? "approximate" : "success");
    return {
      ...geo,
      approximate: isImprecise || geo.approximate,
      accuracyMeters,
      coordinates: { lat: coords.latitude, lng: coords.longitude },
      warnings: [...extraWarnings, ...(geo.warnings || [])],
    };
  }

  onStage?.("detecting_ip");
  try {
    const ipGeo = await customerApi<DetectedAddressResult>("/api/location/ip");
    onStage?.("approximate");
    return {
      ...ipGeo,
      approximate: true,
      warnings: [
        `${denialReason ? `${denialReason} ` : ""}Showing approximate location from your network. Drag the map pin or enter your exact house/flat, street, and PIN code manually.`,
        ...(ipGeo.warnings || []).filter((w) => !/IP/i.test(w)),
      ],
    };
  } catch {
    onStage?.("error");
    throw new Error(
      `${denialReason ? `${denialReason} ` : ""}We could not detect your location automatically. Please enter your delivery address manually.`
    );
  }
}

export function stageLabel(stage: LocationStage): string {
  switch (stage) {
    case "requesting_permission":
      return "Requesting location permission…";
    case "detecting_gps":
      return "Detecting your current location…";
    case "detecting_network":
      return "Trying network positioning…";
    case "resolving_address":
      return "Getting your delivery address…";
    case "detecting_ip":
      return "Checking approximate city from network…";
    default:
      return "Find Location";
  }
}
