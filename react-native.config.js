// Firebase is set up for Android only. Keep its native code out of iOS builds
// until the iOS app is registered in Firebase.
module.exports = {
  dependencies: {
    '@react-native-firebase/app': { platforms: { ios: null } },
    '@react-native-firebase/analytics': { platforms: { ios: null } },
  },
};
