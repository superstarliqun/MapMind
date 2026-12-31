import { createApp } from "vue";
import "./styles/global.css";
import App from "./App.vue";
import MindMap from "./core/model";
import MapAnnotations from "./core/annotations";
import MapExport from "./core/map-export";

declare global {
  interface Window {
    MindMap: typeof MindMap;
    MapAnnotations: typeof MapAnnotations;
    MapExport: typeof MapExport;
    mapMindNative?: boolean;
    prepareDesktopClose?: () => Promise<unknown>;
  }
}

Object.assign(window, { MindMap, MapAnnotations, MapExport });

createApp(App).mount("#app");

void import("./editor/controller");
