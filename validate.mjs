import fs from 'fs';
import * as babel from '@babel/core';

const code = fs.readFileSync('frontend/src/components/maps/GeospatialExplorer.jsx', 'utf8');

try {
  babel.transformSync(code, {
    presets: ['@babel/preset-react'],
    filename: 'GeospatialExplorer.jsx'
  });
  console.log("Syntax is valid!");
} catch (e) {
  console.error("Syntax Error:", e.message);
}
