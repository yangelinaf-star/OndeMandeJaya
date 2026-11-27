// Leave blank for mock mode. Once agreed, enter the model endpoint or a proxy path.
const endpoint = "";
export const demoMode = endpoint === "";

export async function recognize(image, sample) {
  // A mock is a predictable stand-in. It returns the selected dish regardless of the photo.
  if (demoMode) {
    const response = await fetch("/api/mock-recognize?sample=" + encodeURIComponent(sample), {
      method: "POST",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error("Mock request failed");
    return (await response.json()).dishId;
  }

  // Proposed API contract. Adapt the field name and response mapping here with your teammate.
  const form = new FormData();
  form.append("image", image, image.name || "scan.jpg");
  const response = await fetch(endpoint, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Recognition request failed");
  const result = await response.json();
  return result.dishId; // null means no match
}

