// countries.js — perfis por país: emergências, fontes oficiais e centro padrão
// Números de emergência baseiam-se na central telefônica de cada país
// (ex.: 112 em quase toda a Europa, 911 nas Américas anglofônicas).
// Fontes: órgãos governamentais reconhecidos de proteção civil/meteorologia.

export const COUNTRIES = {
  BR: {
    flag: '🇧🇷', name: 'Brasil', center: [-15.0856, -39.9478],
    emergency: [
      { label: { pt: 'Polícia', en: 'Police', es: 'Policía' }, num: '190' },
      { label: { pt: 'SAMU', en: 'Ambulance', es: 'Ambulancia' }, num: '192' },
      { label: { pt: 'Bombeiros', en: 'Fire dept.', es: 'Bomberos' }, num: '193' },
      { label: { pt: 'Defesa Civil', en: 'Civil Defense', es: 'Defensa Civil' }, num: '199' },
    ],
    sources: ['INMET (avisos meteorológicos)', 'CEMADEN (inundações e deslizamentos)', 'Defesa Civil Nacional (SMS 40199)', 'Polícia Federal / polícias estaduais', 'SAMU 192'],
  },
  PT: {
    flag: '🇵🇹', name: 'Portugal', center: [38.7223, -9.1393],
    emergency: [
      { label: { pt: 'Emergência', en: 'Emergency', es: 'Emergencia' }, num: '112' },
    ],
    sources: ['IPMA (meteorologia)', 'Proteção Civil / ANEPC', 'GNR e PSP', 'INEM 112'],
  },
  US: {
    flag: '🇺🇸', name: 'Estados Unidos / Canadá', center: [38.9072, -77.0369],
    emergency: [
      { label: { pt: 'Emergência', en: 'Emergency', es: 'Emergencia' }, num: '911' },
    ],
    sources: ['FEMA', 'National Weather Service', 'USGS (terremotos e deslizamentos)', 'Polícia local / estadual'],
  },
  MX: {
    flag: '🇲🇽', name: 'México', center: [19.4326, -99.1332],
    emergency: [
      { label: { pt: 'Emergência', en: 'Emergency', es: 'Emergencia' }, num: '911' },
    ],
    sources: ['Protección Civil Nacional', 'SMN (meteorología)', 'Policía Federal / estatal'],
  },
  ES: {
    flag: '🇪🇸', name: 'España', center: [40.4168, -3.7038],
    emergency: [
      { label: { pt: 'Emergência', en: 'Emergency', es: 'Emergencia' }, num: '112' },
    ],
    sources: ['Protección Civil (112)', 'AEMET (meteorología)', 'Guardia Civil / Policía Nacional'],
  },
  FR: {
    flag: '🇫🇷', name: 'France', center: [48.8566, 2.3522],
    emergency: [
      { label: { pt: 'Polícia', en: 'Police', es: 'Policía' }, num: '17' },
      { label: { pt: 'Bombeiros', en: 'Fire dept.', es: 'Bomberos' }, num: '18' },
      { label: { pt: 'SAMU', en: 'Ambulance', es: 'Ambulancia' }, num: '115' },
      { label: { pt: 'Emergência UE', en: 'EU emergency', es: 'Emergencia UE' }, num: '112' },
    ],
    sources: ['Météo-France', 'Sécurité Civile / Vigicrues (enchentes)', 'Police et pompiers'],
  },
  DE: {
    flag: '🇩🇪', name: 'Deutschland', center: [52.52, 13.405],
    emergency: [
      { label: { pt: 'Polícia', en: 'Police', es: 'Policía' }, num: '110' },
      { label: { pt: 'Bombeiros', en: 'Fire dept.', es: 'Bomberos' }, num: '112' },
    ],
    sources: ['DWD (Wetter)', 'KATWARN / NINA (alertas)', 'THW und Feuerwehr'],
  },
  GB: {
    flag: '🇬🇧', name: 'United Kingdom', center: [51.5074, -0.1278],
    emergency: [
      { label: { pt: 'Emergência', en: 'Emergency', es: 'Emergencia' }, num: '999' },
      { label: { pt: 'Emergência UE', en: 'EU emergency', es: 'Emergencia UE' }, num: '112' },
    ],
    sources: ['Met Office', 'Environment Agency (enchentes)', 'Police / NHS 999'],
  },
  JP: {
    flag: '🇯🇵', name: '日本 (Japão)', center: [35.6762, 139.6503],
    emergency: [
      { label: { pt: 'Polícia', en: 'Police', es: 'Policía' }, num: '110' },
      { label: { pt: 'Bombeiros/SAMU', en: 'Fire/Ambulance', es: 'Bomberos/Ambulancia' }, num: '119' },
    ],
    sources: ['JMA (terremotos e tsunamis)', 'Fire and Disaster Management Agency', 'Polícia'],
  },
  AU: {
    flag: '🇦🇺', name: 'Australia', center: [-35.2809, 149.13],
    emergency: [
      { label: { pt: 'Emergência', en: 'Emergency', es: 'Emergencia' }, num: '000' },
      { label: { pt: 'Celular', en: 'Mobile', es: 'Móvil' }, num: '112' },
    ],
    sources: ['Bureau of Meteorology', 'State SES (enchentes)', 'Police / Ambulance 000'],
  },
  IN: {
    flag: '🇮🇳', name: 'India', center: [28.6139, 77.209],
    emergency: [
      { label: { pt: 'Emergência', en: 'Emergency', es: 'Emergencia' }, num: '112' },
    ],
    sources: ['IMD (meteorologia)', 'NDRF / NDMA', 'Police 112'],
  },
};

export const COUNTRY_ORDER = ['BR', 'PT', 'US', 'MX', 'ES', 'FR', 'DE', 'GB', 'JP', 'AU', 'IN'];

const REGION = {
  BR: 'BR', PT: 'PT', US: 'US', CA: 'US', MX: 'MX', ES: 'ES', FR: 'FR',
  DE: 'DE', GB: 'GB', IE: 'GB', JP: 'JP', AU: 'AU', IN: 'IN',
};

/** Detecta o país pela região do navegador (pt-BR → BR, en-US → US…) */
export function detectCountry() {
  const langTag = (typeof navigator !== 'undefined' ? navigator.language : 'pt-BR') || 'pt-BR';
  const region = String(langTag).split('-')[1];
  return REGION[region] || 'BR';
}
