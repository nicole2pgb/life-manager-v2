import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Development only: lets a phone on the same Wi-Fi load the dev server
  // (http://<Mac-IP>:3000). Without it, Next blocks the dev JavaScript for any
  // origin other than localhost, so the page never hydrates and buttons do
  // nothing. Matches home-network IPs and *.local hostnames; no effect on
  // production builds.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "*.local"],
};

export default nextConfig;
