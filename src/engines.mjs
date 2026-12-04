// Реестр движков (AI-агентов разработки). Все движки говорят по Agent Client Protocol (ACP),
// поэтому клиент один — AcpAgent; движок задаёт команду запуска, режимы по уровням доступа и особенности вывода.
//
// Устройство:
//   engines/contract.mjs  — контракт адаптера v1 и defineEngine/validateEngine;
//   engines/adapters/*.mjs — описания конкретных CLI;
//   engines/helpers/*.mjs — общие хелперы Grok и OpenCode;
//   engines/core.mjs      — реестр, доступность, режимы, права, каталог, createAgent, проверки версий;
//   engines/index.mjs     — статический список адаптеров и сборка ENGINES.
// Этот файл — façade: прежние импорты продолжают работать.
export * from './engines/index.mjs';
