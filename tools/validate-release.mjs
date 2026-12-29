import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const files = [
  'index.html',
  'js/core/config.js',
  'js/core/api.js',
  'js/core/session.js',
  'js/modules/payments.js',
  'js/modules/team.js',
  'js/modules/agenda.js',
  'js/modules/appointment-create.js',
  'js/modules/appointment-edit.js',
  'js/modules/patient-origin.js',
  'js/modules/goals-board.js',
  'js/modules/additional-services.js',
  'js/modules/package-recommendations.js',
  'js/modules/gift-vouchers.js',
  'js/modules/day-cash.js',
  'js/modules/payment-fees.js',
  'js/modules/day-transfers.js',
  'js/modules/referral-payments.js',
  'js/modules/receipts.js',
  'js/modules/received-payments.js',
  'js/modules/received-payments-match.js',
  'js/modules/received-payments-links.js',
  'js/modules/finance-close.js',
  'js/modules/claude-notes.js',
  'js/modules/trainer-payments.js',
  'js/modules/package-income.js',
  'js/modules/plan-list.js',
  'js/modules/package-load.js',
  'js/modules/packages.js',
  'js/modules/waitlist.js',
  'js/modules/daily-control.js',
  'js/modules/functional-training.js',
  'js/modules/social-agent.js',
  'js/modules/business-intelligence.js'
  ,'js/modules/sidebar-management.js'
  ,'js/modules/commissions-hub.js'
  ,'js/modules/finance-hub.js'
];

function fail(message) {
  throw new Error(`VALIDACIÓN BLOQUEADA: ${message}`);
}

for (const relative of files) {
  const full = `${root}/${relative}`;
  if (!fs.existsSync(full)) fail(`falta ${relative}`);
  if (relative.endsWith('.js')) {
    const result = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
    if (result.status !== 0) fail(`${relative} tiene un error de sintaxis: ${result.stderr.trim()}`);
  }
}

const html = fs.readFileSync(`${root}/index.html`, 'utf8');
const config = fs.readFileSync(`${root}/js/core/config.js`, 'utf8');
const session = fs.readFileSync(`${root}/js/core/session.js`, 'utf8');
const payments = fs.readFileSync(`${root}/js/modules/payments.js`, 'utf8');
const team = fs.readFileSync(`${root}/js/modules/team.js`, 'utf8');
const messages = fs.readFileSync(`${root}/js/modules/message-library.js`, 'utf8');
const packages = fs.readFileSync(`${root}/js/modules/packages.js`, 'utf8');
const waitlist = fs.readFileSync(`${root}/js/modules/waitlist.js`, 'utf8');
const dailyControl = fs.readFileSync(`${root}/js/modules/daily-control.js`, 'utf8');
const functionalTraining = fs.readFileSync(`${root}/js/modules/functional-training.js`, 'utf8');
const adminProfile = fs.readFileSync(`${root}/js/modules/admin-profile-accessibility.js`, 'utf8');
const finance = fs.readFileSync(`${root}/js/modules/finance.js`, 'utf8');
const socialAgent = fs.readFileSync(`${root}/js/modules/social-agent.js`, 'utf8');
const intelligence = fs.readFileSync(`${root}/js/modules/business-intelligence.js`, 'utf8');

if (!config.includes('APPS_SCRIPT_URL')) fail('falta la conexión principal del servidor');
if (!config.includes('ADMIN_DATA_FALLBACK_URL')) fail('falta la ruta de respaldo de lectura');
if (!session.includes('loadAdminData')) fail('falta el cargador protegido de datos');
if (!session.includes('backupApiUrl')) fail('la sesión no tiene respaldo configurado');
if (!session.includes('urls.forEach')) fail('la carga protegida no consulta rutas disponibles en paralelo');
if (!session.includes('adminDataScore')) fail('falta la protección contra respuestas vacías de datos');
if (!payments.includes('savePaymentAndApprove') || !payments.includes('savePlanPayment')) fail('faltan acciones de pago o abono');
if (!payments.includes('operationsLoadPromise')) fail('falta el control de carga única de pagos');
if (!payments.includes('OPERATIONS_CACHE_KEY')) fail('falta el respaldo temporal de la vista de pagos');
if (!payments.includes("'tomorrow'")) fail('falta el filtro de cobros de mañana');
if (!payments.includes('planPersonalizado')) fail('falta el soporte de planes con valor libre');
if (!team.includes('teamLoadPromise')) fail('falta el control de carga de colaboradores');
if (!html.includes('js/modules/payments.js') || !html.includes('js/modules/team.js')) fail('faltan módulos críticos en el panel');
if (!html.includes('session.js?v=20261214-login-error-real')) fail('la sesión no tiene una versión actualizada para evitar caché antiguo');
if (!html.includes('payments.js?v=20261226-unido')) fail('pagos no tiene una versión actualizada para evitar caché antiguo');
if (!html.includes('message-library.js?v=20261001-persistent-delete') || !messages.includes('_mensajesDisponibles')) fail('falta la biblioteca de atención al cliente');
if (!packages.includes('reserveSessionForAppointment') || !packages.includes('reservasCitas')) fail('falta el consecutivo de sesiones reservadas para paquetes');
if (!fs.readFileSync(`${root}/js/modules/agenda.js`, 'utf8').includes('Citas canceladas')) fail('falta la sección separada para citas canceladas');
if (!html.includes('packages.js?v=20261228-no-asistio') || !html.includes('appointment-create.js?v=20261228-plan-activo')) fail('falta la versión de caché para vincular paquetes');
if (!html.includes('waitlist.js?v=20261010-pending-scheduling') || !waitlist.includes('Pendientes por agendar')) fail('falta la lista de pendientes por agendar');
if (!dailyControl.includes("showView('espera')")) fail('falta el acceso rápido a pendientes por agendar');
if (!functionalTraining.includes('CAPACITY = 4') || !functionalTraining.includes("'05:00'")) fail('falta la capacidad u horario del entrenamiento funcional');
if (!functionalTraining.includes('plan3') || !functionalTraining.includes('185000') || !functionalTraining.includes('215000') || !functionalTraining.includes('240000')) fail('faltan los planes de entrenamiento funcional');
if (!html.includes('vEntrenamiento') || !html.includes('functional-training.js?v=20261226-caja')) fail('falta el módulo de entrenamiento funcional en el panel');
if (!adminProfile.includes('sidebar-management.js?v=20261216-menu-6')) fail('el menú de comisiones puede conservar una versión anterior en caché');
if (!fs.readFileSync(`${root}/js/modules/sidebar-management.js`, 'utf8').includes("id:'commercial', label:'Comercial', items:['sb-comisiones'")) fail('Comisiones no está agrupado dentro de Comercial');
if (!fs.readFileSync(`${root}/js/modules/commissions-hub.js`, 'utf8').includes("['referidos', 'Referidos']")) fail('falta la pestaña de Referidos dentro de Comisiones');
if (!fs.readFileSync(`${root}/js/modules/commissions-hub.js`, 'utf8').includes("['convenios', 'Convenios']")) fail('falta la pestaña de Convenios dentro de Comisiones');
const commissions = fs.readFileSync(`${root}/js/modules/commissions.js`, 'utf8');
if (!commissions.includes("lider_nombre") || !commissions.includes('Líder Administrativa y Estratega Comercial')) fail('falta la identificación editable de Michelle como Líder Administrativa');
if (!commissions.includes('Guardado en la base de datos')) fail('falta la confirmación de guardado de las reglas de comisión');
if (!commissions.includes('COMMISSION_MANUAL_ENTRIES_KEY') || !commissions.includes('addManualCommission')) fail('faltan los ajustes manuales de comisión sincronizados');
if (!fs.readFileSync(`${root}/js/modules/commercial-incentives.js`, 'utf8').includes("leaderName:'Michelle'")) fail('las comisiones comerciales no están atribuidas a Michelle por defecto');
const financeHub = fs.readFileSync(`${root}/js/modules/finance-hub.js`, 'utf8');
if (financeHub.includes("['comisiones', 'Comisiones']") || financeHub.includes("'sb-comisiones'")) fail('Finanzas aún contiene un acceso duplicado a Comisiones');
if (!functionalTraining.includes('getMonthlyRevenue') || !functionalTraining.includes('functional_training_v1_backup') || !finance.includes('calcIngresoEntrenamientoMes') || !finance.includes('Entrenamiento funcional')) fail('los ingresos de entrenamiento no están integrados o respaldados correctamente');
if (!html.includes('vRedes') || !html.includes('social-agent.js') || !socialAgent.includes('safeCategories') || !socialAgent.includes('autoPublish = false')) fail('falta el módulo seguro del agente de redes sociales');
if (!html.includes('vInteligencia') || !html.includes('business-intelligence.js') || !intelligence.includes('cashReceived') || !intelligence.includes('uniquePayments')) fail('falta el módulo de inteligencia empresarial o sus controles anti-duplicado');
const intelligenceTest = spawnSync(process.execPath, ['tools/test-business-intelligence.cjs'], { cwd: root, encoding: 'utf8' });
if (intelligenceTest.status !== 0) fail(`fallaron las pruebas de inteligencia empresarial: ${intelligenceTest.stderr.trim() || intelligenceTest.stdout.trim()}`);

console.log(`VALIDACIÓN APROBADA: ${files.length} archivos críticos, acceso, agenda, pagos, planes, colaboradores e inteligencia empresarial presentes.`);
