import React from 'react';
import { Routes, Route } from 'react-router-dom';
import HomePage from './pages/HomePage';
import TopicSetupPage from './pages/TopicSetupPage';
import MaterialUploadPage from './pages/MaterialUploadPage';
import DebateBattlePage from './pages/DebateBattlePage';
import WelcomePage from './pages/WelcomePage';

function App() {
  return (
    <div style={{ minHeight: '100vh', background: '#f5f7fa' }}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/setup" element={<TopicSetupPage />} />
        <Route path="/upload/:debateId" element={<MaterialUploadPage />} />
        <Route path="/battle/:debateId" element={<DebateBattlePage />} />
        <Route path="/welcome" element={<WelcomePage />} />
      </Routes>
    </div>
  );
}

export default App;
