/** @type {import("next").NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@mexc-trader/shared"],
  output: "standalone",
};

export default nextConfig;
