const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const amplifyEnabled = (process.env.EXPO_PUBLIC_CLOUD_BACKEND || "").trim().toLowerCase() === "amplify";

if (!amplifyEnabled) {
  const stub = require.resolve("./lib/amplify-stub.js");
  const previous = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (
      moduleName === "aws-amplify" ||
      moduleName.startsWith("aws-amplify/") ||
      moduleName === "@aws-amplify/react-native" ||
      moduleName.startsWith("@aws-amplify/") ||
      moduleName === "react-native-get-random-values"
    ) {
      return { type: "sourceFile", filePath: stub };
    }
    if (previous) return previous(context, moduleName, platform);
    return context.resolveRequest(context, moduleName, platform);
  };
}

module.exports = config;
