export const BACKEND_URL =
    typeof window !== "undefined"
        ? window.location.protocol === "https:"
            ? "https://submission-rendering-watched-will.trycloudflare.com"
            : `http://${window.location.hostname}:3003`
        : "http://localhost:3003";
export const CLOUDFRONT_URL = "https://d2szwvl7yo497w.cloudfront.net";