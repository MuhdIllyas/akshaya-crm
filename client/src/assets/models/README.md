person.tflite: Google MediaPipe "Selfie Segmentation" (general, 256 x 256), Apache License 2.0.
From the npm package @mediapipe/selfie_segmentation 0.1.1675465747. The model is unchanged; a
960-byte header with TFLite metadata (input is RGB, value / 255) was added in front, which
@mediapipe/tasks-vision needs to read it.
Used by src/utils/whiteBackground.js. It runs in the browser; photos are not sent anywhere.
