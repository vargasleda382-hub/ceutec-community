// Conexión con Supabase (la base de datos en línea).
// Si url y anonKey están vacíos, la app funciona solo en este navegador, como antes.
// Pegue aquí los datos de Supabase → Project Settings → API:
//   url     = "Project URL"        (https://xxxxx.supabase.co)
//   anonKey = "anon public" key    (empieza con eyJ...)
// La anon key es pública por diseño; NUNCA ponga aquí la clave "service_role".
window.CEUTEC_SUPABASE = {
    url: "",
    anonKey: ""
};
