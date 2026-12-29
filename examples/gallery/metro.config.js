const { resolve } = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Both generated packages live in design/, which is not a workspace package.
// Without this they load, but a rebuild never reaches the open page.
config.watchFolders = [...config.watchFolders, resolve(__dirname, "../../design")];

module.exports = config;
