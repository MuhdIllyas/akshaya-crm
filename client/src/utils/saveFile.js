/* Save a file the page has made (a PDF, an image) onto the device.
   In a browser this is an ordinary download. Inside the Android app a WebView cannot
   download such a file by itself, so it is handed straight to the app, which writes it
   to the phone's Downloads folder and opens it. Returns "app" or "browser". */

export const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read the file"));
    reader.onloadend = () => {
      const data = String(reader.result || "");
      resolve(data.slice(data.indexOf(",") + 1));
    };
    reader.readAsDataURL(blob);
  });

export const saveBlob = async (blob, name) => {
  if (window.SahayiApp?.saveFile) {
    window.SahayiApp.saveFile(await toBase64(blob), blob.type || "", name);
    return "app";
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return "browser";
};
