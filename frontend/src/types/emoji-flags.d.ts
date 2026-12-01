declare module 'emoji-flags' {
  const emojiFlags: {
    countryCode(code: string): { code: string; emoji: string; name: string; title: string } | undefined;
  };

  export default emojiFlags;
}
