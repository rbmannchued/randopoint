# Ponto Aleatório

Protótipo Android feito com Capacitor, Leaflet e OpenStreetMap. Pontuações, modo, destino ativo, comentários, fotos e histórico ficam no IndexedDB local do aparelho; não há backend nem conta.

## Regras do protótipo

- **Hardcore:** mantém um destino ativo e não permite gerar outro até registrar a chegada. Trocar de modo não apaga o destino.
- **Noob:** libera um destino novo por dia local. Ao gerar o destino do dia seguinte, um alvo anterior ainda pendente é contado como pulado.
- **Pontuação por modo:** 100 pontos por chegada, até 100 pontos pelo comprimento da rota e 50 pontos por concluir sem pular. Cada chegada só pontua uma vez.
- **Chegada:** exige GPS a até 100 m do alvo; comentário e foto são opcionais. A foto é redimensionada e guardada localmente. É possível apagar memórias sem apagar a pontuação.

O destino é escolhido em caminhos/ruas caminháveis do OpenStreetMap. O app baixa dados geográficos do Overpass usando o centro GPS arredondado a cerca de 100 m, constrói o grafo e calcula a menor distância de caminhada no próprio aparelho. Os dados de caminhos ficam em memória durante a sessão; não são enviados para um backend do app. O fornecedor do mapa e o Overpass recebem as requisições necessárias para servir mapa e dados da área aproximada.

## Gerar o APK de teste

```sh
npm install
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

O arquivo é gerado em `android/app/build/outputs/apk/debug/app-debug.apk`.

## Limitações do protótipo

- A rota e o filtro de água dependem de dados OSM que podem estar incompletos; o app evita áreas mapeadas como água e descarta vias sobre pontes, mas não pode garantir que todo caminho esteja aberto ou seguro.
- A distância é calculada na rede de caminhos baixada, mas a rota externa do Google Maps pode ser diferente. O tempo é uma estimativa de caminhada.
- É necessária internet para o mapa e para carregar o grafo de caminhos. Sem esses dados, o app não gera um ponto em vez de voltar ao sorteio geométrico.
- A data do modo Noob usa o relógio local do aparelho e pode ser alterada pelo usuário.
- O servidor de tiles padrão do OpenStreetMap é para uso leve e de desenvolvimento; um app público precisa escolher um provedor de tiles apropriado ou hospedar seus próprios dados.
