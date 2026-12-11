// =====================================================================
// SISPLAN web — EL UNICO ARCHIVO QUE SE EDITA
//
// Se llena con los datos de Supabase: Project Settings → API.
//   supabaseUrl   "Project URL", por ejemplo https://abcdefgh.supabase.co
//   clavePublica  "anon public" (empieza con eyJ...) o "Publishable key" (sb_publishable_...)
//
// La clave publica NO es secreta: lo que protege los datos son las reglas
// del servidor (supabase\01_identidad.sql y 05_nube.sql). Nunca pongas aqui
// la clave "service_role": esa si es secreta y abre toda la base.
//
// Mientras supabaseUrl este en null, la app abre en MODO DEMOSTRACION con
// datos ficticios (demo.json), para verla antes de montar nada.
// =====================================================================
window.SISPLAN_CONFIG = {
  supabaseUrl: "https://dpvwfckjnyjqskivcato.supabase.co",
  clavePublica: "sb_publishable_cDrMUsDfWx1zJeTxyDoBzw_Mb8CYpMf",
  empresa: "LA ESMERALDA S.A."
};
