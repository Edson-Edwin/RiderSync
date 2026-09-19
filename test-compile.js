const fs = require('fs');
const esbuild = require('esbuild');

async function check() {
  const code = fs.readFileSync('frontend/src/components/maps/GeospatialExplorer.jsx', 'utf8');
  try {
    const result = await esbuild.transform(code, {
      loader: 'jsx',
      jsx: 'automatic'
    });
    console.log("esbuild success!");
    // We can't easily execute it because of imports like maplibre-gl and ../../api
  } catch(e) {
    console.error(e);
  }
}
check();
