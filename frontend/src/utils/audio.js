export function playOggAudio(base64Ogg) {
  try {
    const binary = atob(base64Ogg);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'audio/ogg' });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.play();
    return audio;
  } catch (err) {
    console.error('音频播放失败:', err);
    return null;
  }
}
