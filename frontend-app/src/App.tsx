import { BrowserRouter, Route, Routes } from "react-router-dom";
import Copilot from "./pages/Copilot";
import Chat from "./pages/Chat";
import Record from "./pages/Record";
import "./styles.css";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Copilot />} />
        <Route path="/copilot" element={<Copilot />} />
        <Route path="/transactions" element={<Copilot />} />
        <Route path="/plans" element={<Copilot />} />
        <Route path="/overview" element={<Copilot />} />
        <Route path="/record" element={<Record />} />
        <Route path="/chat" element={<Chat />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
