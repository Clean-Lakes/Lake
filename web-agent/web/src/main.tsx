import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { NativeModelPanelPage } from "./NativeModelPanelPage";
import { initializeAppearance } from "./appearance";
import { initializeFocusModality } from "./focusModality";
import { initializeScrollbarVisibility } from "./scrollbarVisibility";
import { WindowsChrome } from "./WindowsChrome";

initializeAppearance();
initializeFocusModality();
initializeScrollbarVisibility();
if (window.lakeWindowsChrome) document.documentElement.classList.add("lake-windows-chrome");

const root = document.getElementById("root");
if (!root) throw new Error("缺少应用挂载点");
const nativePanel=window.lakeNativeModelPanel?.role==="panel";
createRoot(root).render(<React.StrictMode>{nativePanel?<NativeModelPanelPage/>:<><App /><WindowsChrome /></>}</React.StrictMode>);
