figma.showUI(__html__, { width: 600, height: 600 });

console.log('=== Плагин Component Layout Generator v6 запущен ===');
console.log('Figma API доступен:', typeof figma !== 'undefined');

// Кэш для хранения данных
let librariesCache = [];
let componentsCache = {};
let propertiesCache = {};

// Кэш для стилей
const styleCache = new Map();

// Функция для поиска стиля по полному пути (оптимизированная)
function findStyleByPath(stylePath) {
  // Проверяем кэш
  if (styleCache.has(stylePath)) {
    return styleCache.get(stylePath);
  }
  
  try {
    const localStyles = figma.getLocalPaintStyles();
    
    // Ищем стиль по точному пути
    for (const style of localStyles) {
      if (style.name === stylePath) {
        styleCache.set(stylePath, style);
        return style;
      }
    }
    
    // Ищем по частичному совпадению
    for (const style of localStyles) {
      if (style.name.includes('fill-white-1') || 
          style.name.includes('UI/fill/fill-white-1') ||
          style.name.includes('Components & Styles')) {
        styleCache.set(stylePath, style);
        return style;
      }
    }
    
    // Fallback по короткому имени
    for (const style of localStyles) {
      if (style.name === 'fill-white-1' || 
          style.name === 'UI/fill/fill-white-1' ||
          style.name === 'fill-white') {
        styleCache.set(stylePath, style);
        return style;
      }
    }

    // Если не найден, кэшируем null
    styleCache.set(stylePath, null);
    return null;
  } catch (error) {
    styleCache.set(stylePath, null);
    return null;
  }
}

// Обработчик сообщений от UI
figma.ui.onmessage = async (msg) => {
  try {
    console.log('Получено сообщение от UI:', msg);
    
    switch (msg.type) {
      case 'get-selection':
        console.log('Запрос на получение текущего выделения');
        await checkSelection();
        break;
        
      case 'get-properties':
        console.log('Запрос на получение свойств для компонента:', msg.componentKey);
        await getProperties(msg.componentKey);
        break;
        
      case 'generate-layout':
        console.log('Запрос на создание раскладки:', msg);
        await generateLayout(msg.componentKey, msg.layouts, msg.frameTitle);
        break;
        
      case 'resize':
        console.log('Запрос на изменение размера окна:', msg.width, 'x', msg.height);
        figma.ui.resize(msg.width, msg.height);
        break;
        
      default:
        console.log('Неизвестный тип сообщения:', msg.type);
    }
  } catch (error) {
    console.error('Ошибка в обработчике сообщений:', error);
    figma.ui.postMessage({
      type: 'error',
      message: error.message
    });
  }
};

// Проверка текущего выделения
async function checkSelection() {
  console.log('=== Проверка выделения ===');
  const selection = figma.currentPage.selection;
  console.log('Количество выбранных элементов:', selection.length);
  
  if (selection.length === 0) {
    console.log('Ничего не выбрано');
    figma.ui.postMessage({
      type: 'selection-updated',
      component: null
    });
    return;
  }
  
  const selectedNode = selection[0];
  console.log('Выбранный элемент:', selectedNode.name, 'тип:', selectedNode.type);
  
  let component = null;
  
  // Поддерживаем COMPONENT_SET, COMPONENT и INSTANCE
  if (selectedNode.type === 'COMPONENT_SET') {
    console.log('Выбран COMPONENT_SET');
    component = {
      key: selectedNode.key,
      name: selectedNode.name,
      type: 'component-set',
      remote: selectedNode.remote,
      description: `Набор компонентов "${selectedNode.name}"`
    };
  } else if (selectedNode.type === 'COMPONENT') {
    console.log('Выбран COMPONENT');
    component = {
      key: selectedNode.key,
      name: selectedNode.name,
      type: 'component',
      remote: selectedNode.remote,
      description: `Компонент "${selectedNode.name}"`
    };
  } else if (selectedNode.type === 'INSTANCE') {
    console.log('Выбран INSTANCE');
    try {
      const mainComponent = await selectedNode.getMainComponentAsync();
      if (mainComponent) {
        console.log('Main component:', mainComponent.name, 'тип:', mainComponent.type);
        
        component = {
          key: selectedNode.key, // Используем ключ инстанса для работы с его свойствами
          name: selectedNode.name,
          type: 'instance',
          remote: selectedNode.remote,
          mainComponentKey: mainComponent.key,
          mainComponentName: mainComponent.name,
          mainComponentType: mainComponent.type,
          description: `Инстанс "${selectedNode.name}" (${mainComponent.name})`
        };
      } else {
        console.log('Инстанс без mainComponent');
      }
    } catch (error) {
      console.log('Ошибка при получении mainComponent:', error);
    }
  } else {
    console.log('Выбранный элемент не поддерживается:', selectedNode.type);
  }
  
  console.log('Обработанный компонент:', component);
  
  figma.ui.postMessage({
    type: 'selection-updated',
    component: component
  });
}

// Отслеживание изменений выделения
figma.on('selectionchange', async () => {
  console.log('Изменение выделения');
  await checkSelection();
});

// Функция для очистки имени свойства от ID части
function cleanPropertyName(name) {
  // Убираем часть, которая начинается с # и содержит числа
  return name.replace(/#\d+.*$/, '');
}

// Функция для проверки валидности имени свойства
function isValidPropertyName(name) {
  // Все имена свойств валидны, но некоторые нужно очистить
  return true;
}

// Кэш для маппинга очищенных имен к оригинальным
const propertyNameMapping = new Map();

// Функция для получения оригинального имени свойства
function getOriginalPropertyName(cleanName, component) {
  if (!component || !component.componentProperties) {
    return cleanName;
  }
  
  // Ищем в кэше
  const cacheKey = `${component.key}-${cleanName}`;
  if (propertyNameMapping.has(cacheKey)) {
    return propertyNameMapping.get(cacheKey);
  }
  
  // Ищем в свойствах компонента
  for (const [originalName, property] of Object.entries(component.componentProperties)) {
    const cleanedName = cleanPropertyName(originalName);
    if (cleanedName === cleanName) {
      propertyNameMapping.set(cacheKey, originalName);
      return originalName;
    }
  }
  
  return cleanName; // Fallback
}

// Получение свойств компонента
async function getProperties(componentKey) {
  try {
    console.log('=== Получение свойств ===');
    console.log('componentKey:', componentKey);
    
    let component = null;
    let isInstance = false;
    
    // Ищем компонент в выделении
    console.log('Ищем компонент в текущем выделении...');
    const selection = figma.currentPage.selection;
    console.log('Количество выбранных элементов:', selection.length);
    
    for (const node of selection) {
      console.log('Проверяем узел:', node.name, 'ключ:', node.key, 'тип:', node.type);
      
      if (node.key === componentKey) {
        component = node;
        isInstance = node.type === 'INSTANCE';
        console.log('Найден по ключу в выделении, тип:', node.type);
        break;
      }
    }
    
    if (!component) {
      throw new Error('Компонент не найден');
    }
    
    console.log('Найденный компонент:', component.name, 'тип:', component.type);
    
    const properties = [];
    
    if (component.type === 'COMPONENT_SET') {
      console.log('Обрабатываем COMPONENT_SET');
      const variants = component.children;
      console.log('Количество вариантов:', variants ? variants.length : 'null');

      // Основной источник: variantGroupProperties
      const group = component.variantGroupProperties || {};
      const groupKeys = Object.keys(group);
      if (groupKeys.length > 0) {
        for (const key of groupKeys) {
          const values = Array.isArray(group[key].values) ? group[key].values : [];
          properties.push({
            name: key,
            type: 'VARIANT',
            defaultValue: values[0] || '',
            possibleValues: values.map(v => String(v))
          });
        }
      } else if (variants && variants.length > 0) {
        // Fallback: соберем свойства из variantProperties вариантов
        const collect = new Map();
        for (const v of variants) {
          const vp = v.variantProperties || {};
          for (const [k, val] of Object.entries(vp)) {
            if (!collect.has(k)) collect.set(k, new Set());
            collect.get(k).add(String(val));
          }
        }
        for (const [k, set] of collect.entries()) {
          properties.push({ name: k, type: 'VARIANT', defaultValue: Array.from(set)[0] || '', possibleValues: Array.from(set) });
        }
      } else {
        console.log('Нет вариантов в COMPONENT_SET');
      }
    } else if (component.type === 'COMPONENT') {
      console.log('Обрабатываем COMPONENT');
      if (component.componentProperties) {
        console.log('Количество свойств:', Object.keys(component.componentProperties).length);
        
        for (const [propertyName, property] of Object.entries(component.componentProperties)) {
          // Очищаем имя свойства от ID части
          const cleanName = cleanPropertyName(propertyName);
          console.log(`Анализируем свойство: ${propertyName} -> ${cleanName} (тип: ${property.type})`);
          
          let possibleValues = [];
          
          if (property.type === 'BOOLEAN') {
            possibleValues = ['true', 'false'];
            console.log(`BOOLEAN свойство "${propertyName}" - добавляем стандартные значения`);
          } else if (property.type === 'VARIANT') {
            // Для VARIANT свойств нужно найти все возможные значения
            possibleValues = await getVariantValues(component, propertyName);
            console.log(`VARIANT свойство "${propertyName}" - найдено значений: ${possibleValues.length}`);
          } else if (property.type === 'INSTANCE_SWAP') {
            if (property.value && property.value.name) {
              possibleValues = [property.value.name];
              console.log(`INSTANCE_SWAP свойство "${propertyName}" - найдено значение: ${property.value.name}`);
            } else {
              console.log(`INSTANCE_SWAP свойство "${propertyName}" - нет значения`);
            }
          } else if (property.type === 'TEXT') {
            if (property.value !== undefined && property.value !== null && property.value !== '') {
              possibleValues = [String(property.value)];
              console.log(`TEXT свойство "${propertyName}" - найдено значение: ${property.value}`);
            } else {
              console.log(`TEXT свойство "${propertyName}" - нет значения`);
            }
          } else if (property.type === 'NUMBER') {
            if (property.value !== undefined && property.value !== null) {
              possibleValues = [String(property.value)];
              console.log(`NUMBER свойство "${propertyName}" - найдено значение: ${property.value}`);
            } else {
              console.log(`NUMBER свойство "${propertyName}" - нет значения`);
            }
          } else {
            // Для неизвестных типов проверяем, есть ли вообще какое-то значение
            if (property.value !== undefined && property.value !== null && property.value !== '') {
              possibleValues = [String(property.value)];
              console.log(`Неизвестный тип "${property.type}" для свойства "${propertyName}" - найдено значение: ${property.value}`);
            } else {
              console.log(`Неизвестный тип "${property.type}" для свойства "${propertyName}" - нет значения`);
            }
          }
          
          console.log(`Итоговое количество значений для свойства "${propertyName}": ${possibleValues.length}`, possibleValues);
          
          // Добавляем свойство только если у него есть возможные значения
          if (possibleValues.length > 0) {
            properties.push({
              name: cleanName,
              type: property.type,
              defaultValue: property.defaultValue,
              possibleValues: possibleValues
            });
            console.log(`✅ Добавлено свойство "${cleanName}"`);
          } else {
            console.log(`❌ Пропускаем свойство "${cleanName}" - нет возможных значений`);
          }
        }
      } else {
        console.log('У компонента нет componentProperties');
      }
    } else if (component.type === 'INSTANCE') {
      console.log('Обрабатываем INSTANCE');
      
      // Получаем свойства из инстанса
      if (component.componentProperties) {
        console.log('Количество свойств в инстансе:', Object.keys(component.componentProperties).length);
        
        for (const [propertyName, property] of Object.entries(component.componentProperties)) {
          // Очищаем имя свойства от ID части
          const cleanName = cleanPropertyName(propertyName);
          console.log(`Анализируем свойство инстанса: ${propertyName} -> ${cleanName} (тип: ${property.type})`);
          
          let possibleValues = [];
          
          if (property.type === 'BOOLEAN') {
            possibleValues = ['true', 'false'];
            console.log(`BOOLEAN свойство инстанса "${propertyName}" - добавляем стандартные значения`);
          } else if (property.type === 'VARIANT') {
            // Для VARIANT свойств нужно найти все возможные значения из mainComponent
            try {
              const mainComponent = await component.getMainComponentAsync();
              if (mainComponent) {
                possibleValues = await getVariantValues(mainComponent, propertyName);
                console.log(`VARIANT свойство инстанса "${propertyName}" - найдено значений: ${possibleValues.length}`);
              } else {
                if (property.value !== undefined && property.value !== null && property.value !== '') {
                  possibleValues = [String(property.value)];
                  console.log(`VARIANT свойство инстанса "${propertyName}" - используем текущее значение: ${property.value}`);
                } else {
                  console.log(`VARIANT свойство инстанса "${propertyName}" - нет mainComponent и нет значения`);
                }
              }
            } catch (error) {
              console.log(`Ошибка при получении mainComponent для свойства "${propertyName}":`, error);
              if (property.value !== undefined && property.value !== null && property.value !== '') {
                possibleValues = [String(property.value)];
              }
            }
          } else if (property.type === 'INSTANCE_SWAP') {
            if (property.value && property.value.name) {
              possibleValues = [property.value.name];
              console.log(`INSTANCE_SWAP свойство инстанса "${propertyName}" - найдено значение: ${property.value.name}`);
            } else {
              console.log(`INSTANCE_SWAP свойство инстанса "${propertyName}" - нет значения`);
            }
          } else if (property.type === 'TEXT') {
            if (property.value !== undefined && property.value !== null && property.value !== '') {
              possibleValues = [String(property.value)];
              console.log(`TEXT свойство инстанса "${propertyName}" - найдено значение: ${property.value}`);
            } else {
              console.log(`TEXT свойство инстанса "${propertyName}" - нет значения`);
            }
          } else if (property.type === 'NUMBER') {
            if (property.value !== undefined && property.value !== null) {
              possibleValues = [String(property.value)];
              console.log(`NUMBER свойство инстанса "${propertyName}" - найдено значение: ${property.value}`);
            } else {
              console.log(`NUMBER свойство инстанса "${propertyName}" - нет значения`);
            }
          } else {
            // Для неизвестных типов проверяем, есть ли вообще какое-то значение
            if (property.value !== undefined && property.value !== null && property.value !== '') {
              possibleValues = [String(property.value)];
              console.log(`Неизвестный тип "${property.type}" для свойства инстанса "${propertyName}" - найдено значение: ${property.value}`);
            } else {
              console.log(`Неизвестный тип "${property.type}" для свойства инстанса "${propertyName}" - нет значения`);
            }
          }
          
          console.log(`Итоговое количество значений для свойства инстанса "${propertyName}": ${possibleValues.length}`, possibleValues);
          
          // Добавляем свойство только если у него есть возможные значения
          if (possibleValues.length > 0) {
            properties.push({
              name: cleanName,
              type: property.type,
              defaultValue: property.defaultValue,
              possibleValues: possibleValues,
              currentValue: property.value
            });
            console.log(`✅ Добавлено свойство инстанса "${cleanName}"`);
          } else {
            console.log(`❌ Пропускаем свойство инстанса "${cleanName}" - нет возможных значений`);
          }
        }
      } else {
        console.log('У инстанса нет componentProperties');
      }
    } else {
      console.log('Неподдерживаемый тип компонента:', component.type);
      throw new Error('Неподдерживаемый тип компонента');
    }
    
    console.log('=== ИТОГОВЫЙ РЕЗУЛЬТАТ ===');
    console.log('Найдено свойств:', properties.length);
    console.log('Свойства:', properties);
    
    propertiesCache[componentKey] = properties;
    
    if (properties.length === 0) {
      console.log('Отправляем ошибку: Не найдено свойств');
      figma.ui.postMessage({
        type: 'error',
        message: 'Не найдено свойств у выбранного компонента.'
      });
    } else {
      console.log('Отправляем свойства в UI');
      figma.ui.postMessage({
        type: 'properties-loaded',
        properties: properties
      });
    }
  } catch (error) {
    throw new Error('Не удалось загрузить свойства: ' + error.message);
  }
}

// Получение возможных значений для VARIANT свойства
async function getVariantValues(component, propertyName) {
  console.log(`Получаем возможные значения для VARIANT свойства "${propertyName}"`);
  
  const possibleValues = new Set();
  
  // Хелпер для case-insensitive поиска ключа в объекте
  const findKeyCI = (obj, key) => {
    if (!obj) return null;
    const target = String(key).toLowerCase();
    for (const k of Object.keys(obj)) {
      if (String(k).toLowerCase() === target) return k;
    }
    return null;
  };
  
  // Сначала определим тип свойства
  let propertyType = null;
  if (component.componentProperties) {
    const propKey = findKeyCI(component.componentProperties, propertyName);
    if (propKey) {
      propertyType = component.componentProperties[propKey].type;
      console.log(`Тип свойства "${propertyName}": ${propertyType}`);
    }
  }
  
  // Для BOOLEAN свойств всегда возвращаем ['true', 'false']
  if (propertyType === 'BOOLEAN') {
    console.log(`BOOLEAN свойство "${propertyName}" - возвращаем стандартные значения: ['true', 'false']`);
    return ['true', 'false'];
  }
  
  // 1) Если это COMPONENT_SET и есть variantGroupProperties — используем их как источник истинных значений
  if (component.type === 'COMPONENT_SET') {
    const group = component.variantGroupProperties;
    const key = findKeyCI(group, propertyName);
    if (key && group[key] && Array.isArray(group[key].values)) {
      group[key].values.forEach(v => possibleValues.add(String(v)));
    } else if (component.children) {
      // Fallback: соберём значения из вариантов
      for (const variant of component.children) {
        if (variant.componentProperties) {
          const propKey = findKeyCI(variant.componentProperties, propertyName);
          if (propKey) {
            const prop = variant.componentProperties[propKey];
            possibleValues.add(String(prop.value));
          }
        }
      }
    }
  }
  // 2) Если это COMPONENT и родитель COMPONENT_SET — берём значения из variantGroupProperties родителя
  else if (component.type === 'COMPONENT' && component.parent && component.parent.type === 'COMPONENT_SET') {
    const group = component.parent.variantGroupProperties;
    const key = findKeyCI(group, propertyName);
    if (key && group[key] && Array.isArray(group[key].values)) {
      group[key].values.forEach(v => possibleValues.add(String(v)));
    } else {
      // Fallback по вариантам родителя
      for (const variant of component.parent.children || []) {
        if (variant.componentProperties) {
          const propKey = findKeyCI(variant.componentProperties, propertyName);
          if (propKey) {
            const prop = variant.componentProperties[propKey];
            possibleValues.add(String(prop.value));
          }
        }
      }
    }
  }
  // 3) Иначе пробуем текущее значение как единственное
  else if (component.componentProperties) {
    const propKey = findKeyCI(component.componentProperties, propertyName);
    if (propKey) {
      const prop = component.componentProperties[propKey];
      possibleValues.add(String(prop.value));
    }
  }
  
  console.log(`Найдено ${possibleValues.size} возможных значений:`, Array.from(possibleValues));
  return Array.from(possibleValues);
}

// Создание раскладки компонентов (оптимизированная версия)
async function generateLayout(componentKey, layouts, frameTitle = 'Все раскладки') {
  try {
    console.log('=== Создание раскладки ===');
    
    // Проверяем входные данные
    if (!layouts || !Array.isArray(layouts) || layouts.length === 0) {
      throw new Error('Неверные данные раскладок: ожидается непустой массив');
    }
    
    // Быстрый поиск компонента в выделении
    const component = figma.currentPage.selection.find(node => node.key === componentKey);
    
    if (!component) {
      throw new Error('Компонент не найден');
    }
    
    console.log('Компонент:', component.name, 'тип:', component.type);
    
    // Быстрое получение вариантов
    let variants = [];
    
    if (component.type === 'COMPONENT_SET') {
      variants = component.children;
    } else if (component.type === 'COMPONENT') {
      if (component.parent && component.parent.type === 'COMPONENT_SET') {
        variants = component.parent.children;
      } else {
        variants = [component];
      }
    } else if (component.type === 'INSTANCE') {
      try {
        const main = await component.getMainComponentAsync();
        if (main) {
          if (main.type === 'COMPONENT_SET') {
            variants = main.children;
          } else if (main.type === 'COMPONENT' && main.parent && main.parent.type === 'COMPONENT_SET') {
            variants = main.parent.children;
          } else {
            variants = [main];
          }
        } else {
          variants = [component];
        }
      } catch (error) {
        console.log('Ошибка при получении mainComponent:', error);
        variants = [component];
      }
    }
    
    console.log('Вариантов для обработки:', variants.length);
    
    if (!variants || variants.length === 0) {
      throw new Error('Варианты компонента не найдены');
    }
    
    console.log('Всего вариантов для обработки:', variants.length);
    
    // Быстрое создание основного фрейма
    const mainFrame = figma.createFrame();
    mainFrame.name = frameTitle;
    
    // Настройка фрейма одной командой
    Object.assign(mainFrame, {
      layoutMode: "HORIZONTAL",
      primaryAxisSizingMode: "AUTO",
      counterAxisSizingMode: "AUTO",
      paddingLeft: 36,
      paddingRight: 36,
      paddingTop: 36,
      paddingBottom: 36,
      itemSpacing: 36,
      counterAxisAlignItems: "MIN",
      fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }]
    });
    
    // Быстрое применение стиля (если найден)
    const fillStyle = findStyleByPath('!💎 Components & Styles UI/fill/fill-white-1');
    if (fillStyle) {
      try {
        mainFrame.fillStyleId = fillStyle.id;
      } catch (e) {
        // Оставляем белый цвет по умолчанию
      }
    }
  
  // Обрабатываем каждую раскладку
    for (let layoutIndex = 0; layoutIndex < layouts.length; layoutIndex++) {
      console.log(`=== НАЧАЛО ИТЕРАЦИИ ${layoutIndex + 1} ===`);
      
      const layoutProperties = layouts[layoutIndex];
      console.log(`Обрабатываем раскладку ${layoutIndex + 1}:`, layoutProperties);
      
      // Проверяем, что layoutProperties является массивом
      if (!layoutProperties || !Array.isArray(layoutProperties) || layoutProperties.length === 0) {
        console.log(`Пропускаем раскладку ${layoutIndex + 1}: неверные данные`);
        continue;
      }
      
      // Быстрое создание фрейма раскладки
      const layoutFrame = figma.createFrame();
      layoutFrame.name = `Раскладка ${layoutIndex + 1}`;
      
      // Настройка фрейма раскладки одной командой
      Object.assign(layoutFrame, {
        layoutMode: "VERTICAL",
        primaryAxisSizingMode: "AUTO",
        counterAxisSizingMode: "AUTO",
        paddingLeft: 0,
        paddingRight: 0,
        paddingTop: 0,
        paddingBottom: 0,
        itemSpacing: 24,
        counterAxisAlignItems: "MIN",
        fills: []
      });
      
      mainFrame.appendChild(layoutFrame);
      
      // Проверяем, есть ли свойства с опцией "Все значения"
      const hasAllValuesProperty = layoutProperties.some(prop => prop.value === '__ALL_VALUES__');
      
      if (hasAllValuesProperty) {
        console.log('Найдены свойства с опцией "Все значения", создаем раскладки для всех комбинаций');
        
        // Находим все свойства с опцией "Все значения"
        const allValuesProperties = layoutProperties.filter(prop => prop.value === '__ALL_VALUES__');
        const otherProperties = layoutProperties.filter(prop => prop.value !== '__ALL_VALUES__');
        
        console.log(`Найдено ${allValuesProperties.length} свойств с опцией "Все значения":`, allValuesProperties.map(p => p.name));
        
        // Получаем все возможные значения для каждого свойства
        const allValuesMap = {};
        for (const prop of allValuesProperties) {
          console.log(`Обрабатываем свойство "${prop.name}" с опцией "Все значения"`);
          console.log(`Доступные варианты:`, variants.map(v => ({ name: v.name, type: v.type })));
          const possibleValues = getAllPossibleValuesForProperty(prop.name, variants, component);
          console.log(`Найдено ${possibleValues.length} возможных значений для свойства "${prop.name}":`, possibleValues);
          // Если значений нет — просто пропустим это свойство
          if (possibleValues.length > 0) {
            allValuesMap[prop.name] = possibleValues;
          } else {
            console.warn(`Нет значений для свойства "${prop.name}" — пропускаем при комбинировании`);
          }
        }
        
        // Если после фильтрации ничего не осталось, просто обработаем как обычную раскладку
        if (Object.keys(allValuesMap).length === 0) {
          console.warn('Нет свойств с конкретными значениями для "Все значения" — создаем обычную раскладку без комбинаций');
          await processLayout(layoutFrame, layoutProperties.filter(p => p.value !== '__ALL_VALUES__'), layoutIndex, 0, component, variants);
          continue;
        }
        
        // Генерируем все возможные комбинации значений
        const combinations = generateCombinations(allValuesMap);
        console.log(`Создаем ${combinations.length} раскладок для всех комбинаций:`, combinations);
        
        // Создаем отдельную раскладку для каждой комбинации
        for (let comboIndex = 0; comboIndex < combinations.length; comboIndex++) {
          const combination = combinations[comboIndex];
          console.log(`Создаем раскладку для комбинации ${comboIndex + 1}:`, combination);
          
          // Создаем новую раскладку с конкретными значениями
          const newLayoutProperties = [
            ...otherProperties,
            ...Object.entries(combination).map(([name, value]) => ({ name, value }))
          ];
          
          // Обрабатываем эту раскладку
          await processLayout(layoutFrame, newLayoutProperties, layoutIndex, comboIndex, component, variants);
        }
      } else {
        // Обычная обработка раскладки без опции "Все значения"
        await processLayout(layoutFrame, layoutProperties, layoutIndex, 0, component, variants);
      }
    }
    
    // Быстрая очистка клонированных инстансов
    const originalComponent = figma.currentPage.selection.find(node => node.key === componentKey);
    
    if (originalComponent && originalComponent.parent) {
      const siblings = originalComponent.parent.children;
      
      // Удаляем клонированные инстансы рядом с исходным компонентом
      for (let i = siblings.length - 1; i >= 0; i--) {
        const sibling = siblings[i];
        if (sibling.type === 'INSTANCE' && 
            sibling.key !== componentKey && 
            sibling.name.includes(component.name)) {
          try {
            sibling.remove();
          } catch (error) {
            // Игнорируем ошибки удаления
          }
        }
      }
    }
    

    
    // Позиционируем основной фрейм
    mainFrame.x = figma.viewport.center.x - mainFrame.width / 2;
    mainFrame.y = figma.viewport.center.y - mainFrame.height / 2;
    
    // Выбираем созданный фрейм
    figma.currentPage.selection = [mainFrame];
    figma.viewport.scrollAndZoomIntoView([mainFrame]);
    
    figma.notify('Раскладка создана!', { timeout: 2000 });
    
    figma.ui.postMessage({
      type: 'layout-created'
    });
    
  } catch (error) {
    throw new Error('Ошибка при создании раскладки: ' + error.message);
  }
}



// Проверка валидности имени свойства
function isValidPropertyName(propertyName) {
  // Проверяем, что имя свойства не содержит специальные символы или ссылки
  if (!propertyName || typeof propertyName !== 'string') {
    return false;
  }
  
  // Проверяем на наличие специальных символов Figma (ссылки на компоненты)
  if (propertyName.includes('#') || propertyName.includes(':')) {
    return false;
  }
  
  // Проверяем на наличие недопустимых символов
  const invalidChars = /[<>:"/\\|?*\x00-\x1f]/;
  if (invalidChars.test(propertyName)) {
    return false;
  }
  
  // Проверяем, что имя не слишком длинное
  if (propertyName.length > 100) {
    return false;
  }
  
  return true;
}

// Генерация всех возможных комбинаций значений свойств
function generateCombinations(allValuesMap) {
  const propertyNames = Object.keys(allValuesMap);
  const combinations = [];
  
  // Если нет свойств, возвращаем пустой массив
  if (propertyNames.length === 0) {
    return combinations;
  }
  
  // Рекурсивная функция для генерации комбинаций
  function generateRecursive(index, currentCombination) {
    if (index === propertyNames.length) {
      // Достигли конца - добавляем комбинацию
      combinations.push(Object.assign({}, currentCombination));
      return;
    }
    
    const propertyName = propertyNames[index];
    const values = allValuesMap[propertyName];
    
    // Для каждого значения текущего свойства
    for (const value of values) {
      currentCombination[propertyName] = value;
      generateRecursive(index + 1, currentCombination);
    }
  }
  
  // Начинаем генерацию с первого свойства
  generateRecursive(0, {});
  
  console.log(`Сгенерировано ${combinations.length} комбинаций для свойств:`, propertyNames);
  return combinations;
}

// Получение всех возможных значений для свойства
function getAllPossibleValuesForProperty(propertyName, variants, component = null) {
  console.log(`Поиск значений для свойства: "${propertyName}" (${variants.length} вариантов)`);

  // Хелпер: поиск ключа без учета регистра
  const findKeyCI = (obj, key) => {
    if (!obj) return null;
    const target = String(key).toLowerCase();
    for (const k of Object.keys(obj)) {
      if (String(k).toLowerCase() === target) return k;
    }
    return null;
  };

  // Сначала определим тип свойства, чтобы правильно обработать BOOLEAN
  let propertyType = null;
  
  // Попробуем найти тип в component (если передан)
  if (component && component.componentProperties) {
    const key = findKeyCI(component.componentProperties, propertyName);
    if (key && component.componentProperties[key]) {
      propertyType = component.componentProperties[key].type;
      console.log(`Тип свойства "${propertyName}" найден в component: ${propertyType}`);
    }
  }
  
  // Если не нашли в component, попробуем в вариантах
  if (!propertyType && variants && variants.length > 0) {
    const firstVariant = variants[0];
    console.log(`Проверяем первый вариант:`, firstVariant.name, 'тип:', firstVariant.type);
    console.log(`componentProperties первого варианта:`, Object.keys(firstVariant.componentProperties || {}));
    
    if (firstVariant.componentProperties) {
      // Ищем по оригинальному имени свойства
      const key = findKeyCI(firstVariant.componentProperties, propertyName);
      console.log(`Поиск ключа "${propertyName}" в componentProperties, найден:`, key);
      
      if (key && firstVariant.componentProperties[key]) {
        propertyType = firstVariant.componentProperties[key].type;
        console.log(`Тип свойства "${propertyName}": ${propertyType}`);
      } else {
        console.log(`Свойство "${propertyName}" не найдено в componentProperties первого варианта`);
      }
    }
  }

  // Для BOOLEAN свойств всегда возвращаем ['true', 'false']
  if (propertyType === 'BOOLEAN') {
    console.log(`BOOLEAN свойство "${propertyName}" - возвращаем стандартные значения: ['true', 'false']`);
    return ['true', 'false'];
  }

  // Попытка 1: если варианты принадлежат одному COMPONENT_SET — берём порядок значений из variantGroupProperties
  if (variants && variants.length > 0) {
    const maybeSet = variants[0] && variants[0].parent && variants[0].parent.type === 'COMPONENT_SET' ? variants[0].parent : null;
    if (maybeSet && maybeSet.variantGroupProperties) {
      const key = findKeyCI(maybeSet.variantGroupProperties, propertyName);
      const group = maybeSet.variantGroupProperties;
      if (key && group[key] && Array.isArray(group[key].values)) {
        const ordered = group[key].values.map(v => String(v));
        console.log('Значения из variantGroupProperties (с сохранением порядка):', ordered);
        return ordered;
      }
    }
  }

  // Попытка 2 (fallback): собрать уникальные значения, сканируя варианты
  const possibleValues = [];
  const added = new Set();
  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];
    console.log(`Проверяем вариант ${i + 1}:`, variant.name, 'тип:', variant.type);

    // componentProperties (без учета регистра ключа)
    if (variant.componentProperties) {
      const key = findKeyCI(variant.componentProperties, propertyName);
      if (key && variant.componentProperties[key]) {
        const value = String(variant.componentProperties[key].value);
        if (!added.has(value)) {
          added.add(value);
          possibleValues.push(value);
        }
        console.log(`Найдено значение в componentProperties: ${propertyName} = ${value}`);
      }
    }

    // variantProperties (ключи чувствительны к регистру в Figma, но попробуем CI)
    if (variant.variantProperties) {
      const direct = variant.variantProperties[propertyName];
      const ciKey = !direct ? findKeyCI(variant.variantProperties, propertyName) : propertyName;
      const val = direct || (ciKey ? variant.variantProperties[ciKey] : undefined);
      if (val !== undefined) {
        const value = String(val);
        if (!added.has(value)) {
          added.add(value);
          possibleValues.push(value);
        }
        console.log(`Найдено значение в variantProperties: ${propertyName} = ${value}`);
      }
    }
  }

  console.log(`Итоговые найденные значения для "${propertyName}":`, possibleValues);
  console.log(`Количество уникальных значений: ${possibleValues.length}`);
  return possibleValues;
}



// Обработка одной раскладки (оптимизированная)
async function processLayout(layoutFrame, layoutProperties, layoutIndex, valueIndex, component, variants) {
  // Быстрое создание инстанса
  let instance;
  
  if (component.type === 'INSTANCE') {
    instance = component.clone();
  } else if (component.type === 'COMPONENT') {
    instance = component.createInstance();
  } else if (component.type === 'COMPONENT_SET') {
    const baseVariant = variants[0];
    if (!baseVariant) {
      throw new Error('Нет доступных вариантов для создания инстанса из COMPONENT_SET');
    }
    instance = baseVariant.createInstance();
  } else {
    throw new Error('Неподдерживаемый тип компонента для генерации инстанса');
  }

  // Быстрое применение свойств
  if (instance.componentProperties && layoutProperties.length > 0) {
    const propertiesToSet = {};
    
    for (const { name: propertyName, value: propertyValue } of layoutProperties) {
      const originalPropertyName = getOriginalPropertyName(propertyName, component);
      const prop = instance.componentProperties[originalPropertyName];
      
      if (prop) {
        if (prop.type === 'BOOLEAN') {
          propertiesToSet[originalPropertyName] = propertyValue.toLowerCase() === 'true' || propertyValue === '1';
        } else {
          propertiesToSet[originalPropertyName] = propertyValue;
        }
      }
    }

    if (Object.keys(propertiesToSet).length > 0) {
      try {
        instance.setProperties(propertiesToSet);
      } catch (error) {
        console.error('Ошибка при применении свойств:', error);
      }
    }
  }

  // Быстрое завершение
  instance.name = `${component.name} - ${getVariantDescription(instance, layoutProperties, component)}`;
  layoutFrame.appendChild(instance);
}

// Получение описания варианта для имени (только указанные свойства)
function getVariantDescription(variant, layoutProperties, component) {
  if (!variant.componentProperties) {
    return 'default';
  }
  
  const descriptions = [];
  
  // Показываем только те свойства, которые были указаны в плагине
  for (const { name: propertyName, value: propertyValue } of layoutProperties) {
    // Получаем оригинальное имя свойства
    const originalPropertyName = getOriginalPropertyName(propertyName, component);
    
    if (variant.componentProperties[originalPropertyName]) {
      const property = variant.componentProperties[originalPropertyName];
      
      if (property.type === 'BOOLEAN') {
        descriptions.push(`${propertyName}=${property.value}`);
      } else if (property.type === 'VARIANT') {
        descriptions.push(`${propertyName}=${property.value}`);
      } else if (property.type === 'INSTANCE_SWAP' && property.value) {
        descriptions.push(`${propertyName}=${property.value.name}`);
      } else {
        descriptions.push(`${propertyName}=${property.value}`);
      }
    }
  }
  
  return descriptions.join(', ') || 'default';
}
