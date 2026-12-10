/* Runtime settings: where the page finds its data. No keys are needed (the map is drawn with D3 in SVG). */
window.NN_CONFIG = {
  dataUrl: 'data/',          // territorios.json, metricas.json (pipeline/neonatal/04_score.py)
  geoUrl: 'data/geo/',      // municipios_sp.geojson, regioes_saude_sp.geojson, drs_sp.geojson, rras_sp.geojson, divisoes_sp.json
  codeUrl: 'databricks/',    // downloadable Databricks code
  backUrl: 'https://edneimendes.com.br/'
};
