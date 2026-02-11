#!/bin/bash

echo "🚀 Застосування виправлень для P2P Месенджера..."
echo ""

# Перевірка чи існують файли
if [ ! -f "public/index.html" ]; then
    echo "❌ Помилка: public/index.html не знайдено"
    echo "Переконайтеся, що ви в правильній директорії"
    exit 1
fi

# Створення резервних копій
echo "📦 Створення резервних копій..."
cp public/index.html public/index.html.backup
echo "✅ Резервна копія: public/index.html.backup"

# Додавання патчу в index.html
echo ""
echo "🔧 Застосування патчу до index.html..."

# Перевірка чи вже застосовано патч
if grep -q "app-multi-device.js" public/index.html; then
    echo "⚠️  Патч вже застосовано!"
else
    # Додати підключення app-multi-device.js перед </body>
    sed -i 's|</body>|    <script src="app-multi-device.js"></script>\n</body>|' public/index.html
    echo "✅ Додано підключення app-multi-device.js"
    
    # Додати поле пароля відновлення
    # Знайти поле hint і додати після нього
    if grep -q "regRecoveryPassword" public/index.html; then
        echo "✅ Поле пароля відновлення вже існує"
    else
        echo "⚠️  Додайте вручну поле пароля відновлення з файлу index-patch.html"
    fi
fi

# Перевірка чи існує app-multi-device.js
if [ ! -f "public/app-multi-device.js" ]; then
    echo "❌ Помилка: public/app-multi-device.js не знайдено"
    exit 1
fi

echo ""
echo "✨ ГОТОВО!"
echo ""
echo "📋 Наступні кроки:"
echo "1. Перегляньте файл public/index-patch.html"
echo "2. Додайте вручну елементи форми реєстрації та налаштувань"
echo "3. Запустіть сервер: npm start"
echo "4. Відкрийте http://localhost:3000"
echo ""
echo "🔄 Резервні копії збережені:"
echo "   - public/index.html.backup"
echo ""
echo "✅ Патч застосовано успішно!"
