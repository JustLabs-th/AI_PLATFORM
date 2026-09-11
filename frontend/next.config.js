/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverActions: {
      bodySizeLimit: '2gb',
    },
    proxyClientMaxBodySize: '2gb',
  },
  serverExternalPackages: ['socket.io', 'mssql', 'archiver'],
};

module.exports = nextConfig;
