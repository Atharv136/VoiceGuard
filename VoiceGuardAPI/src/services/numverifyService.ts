import axios from "axios";

const NUMVERIFY_KEY = process.env.NUMVERIFY_API_KEY || "";
const BASE_URL = "http://apilayer.net/api/validate";

interface NumVerifyResponse {
  valid: boolean;
  number: string;
  local_format: string;
  international_format: string;
  country_prefix: string;
  country_code: string;
  country_name: string;
  location: string;
  carrier: string;
  line_type: string;
}

/**
 * Validates a phone number and fetches carrier information using NumVerify.
 */
export async function getPhoneDetails(number: string) {
  if (!NUMVERIFY_KEY) {
    return { carrier: "Unknown", lineType: "mobile", circle: "India" };
  }

  try {
    // Ensure number has 91 prefix for Indian numbers
    const cleanNumber = number.replace(/\D/g, "");
    const formattedNumber = cleanNumber.length === 10 ? `91${cleanNumber}` : cleanNumber;

    const response = await axios.get(BASE_URL, {
      params: {
        access_key: NUMVERIFY_KEY,
        number: formattedNumber,
        country_code: "IN",
        format: 1
      },
      timeout: 5000
    });

    const data = response.data as NumVerifyResponse;

    return {
      carrier: data.carrier || "Unknown",
      lineType: data.line_type || "mobile",
      circle: data.location || "India"
    };
  } catch (err) {
    console.error("[NumVerify] Error:", (err as Error).message);
    return { carrier: "Unknown", lineType: "mobile", circle: "India" };
  }
}
