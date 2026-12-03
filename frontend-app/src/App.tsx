import { BrowserRouter, Route, Routes } from "react-router-dom";
import Home from "./pages/Home";
import Copilot from "./pages/Copilot";
import Chat from "./pages/Chat";
import Record from "./pages/Record";
import "./styles.css";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={import.meta.env.VITE_DEMO === "true" ? <Copilot /> : <Home />} />
        <Route path="/copilot" element={<Copilot />} />
        <Route path="/record" element={<Record />} />
        <Route path="/chat" element={<Chat />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
