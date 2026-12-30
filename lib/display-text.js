// Ignore joiners only in context while checking controls. Keep the original text for display.
const wordJoiner = /(?<=(?!\p{Script=Latin})\p{L}\p{M}*)[\u200C\u200D](?=(?!\p{Script=Latin})\p{L})/gu
const emojiJoiner =
  /(?<=\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)\u200D(?=\p{Extended_Pictographic})/gu

export function unsafeDisplayText(value) {
  const checked = value
    .replace(wordJoiner, '')
    .replace(emojiJoiner, '')
    .replace(/[\r\n\t]/g, '')
  return !value.isWellFormed() || /[\p{Cc}\p{Cf}]/u.test(checked)
}
