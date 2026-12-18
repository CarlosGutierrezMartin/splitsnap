# Diseño de Splitn

**Intención:** repartir una cuenta sin ruido. Lo tuyo en tinta, lo de los demás en gris; el color solo aparece cuando significa algo.

**Principios**
1. Casi monocromo: tinta para "lo tuyo" y la acción principal, gris para lo ajeno.
2. Color con significado: verde = la suma cuadra / todo repartido; coral = falta por repartir o hay que revisar.
3. Redondeado y con aire: píldoras para controles, tarjetas de 28 px, márgenes de 16–24 px.

**Tokens** (`index.css`, con modo oscuro en `.dark`)
- Lienzo `#F4F4F1` · superficie `#FFFFFF` · tinta `#1B1D1F` · texto apagado `#73767B`
- Ajeno `#E4E4DF` / `#55585D` · correcto `#3F6B4E` sobre `#E3EDE4` · pendiente `#B4532F` sobre `#FBF0EB`
- Radios: controles en píldora (`rounded-full`), tarjetas `28px`. Toques ≥ 44 px.

**Tipografía:** Figtree (SIL OFL, `public/fonts/Figtree-OFL.txt`), auto-hospedada para no conectar con terceros; cifras tabulares. Satoshi se descartó: su licencia no permite publicarla en un repositorio público.

**Logo:** ticket partido en dos mitades (`components/Logo.tsx`); mitad tinta y mitad gris, se invierte en oscuro. Iconos PWA en `public/icons/`.

**Movimiento:** suave y breve; se respeta "reducir movimiento".
