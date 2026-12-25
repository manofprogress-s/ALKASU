# ALKASU — İş Kuralları (v1)

> Belge sürümü: 1.0 · Tarih: 29.09.2026
> Kural kodları (ör. **S-03**) koddaki testlerde ve hata mesajlarında referans olarak kullanılır.
> "Ayar" ile işaretli değerler yönetici tarafından Ayarlar ekranından değiştirilebilir.

## 1. Genel

- **G-01** Her kayıt bir işletmeye (`business_id`) bağlıdır. Stok ve kasa kayıtları ayrıca bir lokasyona (`location_id`) bağlıdır. v1'de tek işletme ve tek lokasyon ("Merkez") bulunur.
- **G-02** Tüm zaman damgaları UTC olarak saklanır. Gösterim ve gün/ay sınırları Europe/Istanbul saat dilimine göre yapılır.
- **G-03** Para birimi TRY'dir. Tutarlar 2 ondalık basamakla saklanır, birim maliyetler 4 ondalık basamakla. Yuvarlama satır bazında "yarım yukarı" yöntemiyle yapılır, fiş toplamı yuvarlanmış satırların toplamıdır.
- **G-04** Finansal ve stok kayıtları silinmez. Düzeltme yalnızca ters kayıt veya düzeltme hareketiyle yapılır.
- **G-05** Kritik işlemler denetim kaydı üretir (bkz. §12).

## 2. Birimler ve dönüşüm

- **B-01** Her ürünün bir **temel birimi** vardır (adet, şişe, damacana...). Stok yalnızca temel birimde, tam sayı olarak tutulur.
- **B-02** Ürünün en fazla iki ek birimi olabilir (varsayılan adlar "Paket" ve "Koli"). Her ek birimin çarpanı tam sayıdır ve 1'den büyüktür (ör. 1 koli = 12 adet).
- **B-03** Satış ve mal kabulde herhangi bir birim seçilebilir. Stoğa etkisi `miktar × çarpan` kadar temel birimdir.
- **B-04** Koli açıp tek adet satmak için ayrı bir işlem gerekmez; stok zaten temel birimde tutulur.
- **B-05** Farklı ambalajlar (ör. 0,5 L 6'lı ve 0,5 L 12'li) aynı temel ürünün ek birimleri olarak tanımlanabilir. İçerik farklıysa (1,5 L ve 0,5 L gibi) ayrı ürün tanımlanır.
- **B-06** Kullanımda olan bir ek birimin çarpanı değiştirilemez; yeni bir birim tanımlanır ve eskisi pasife alınır. Bu, geçmiş hareketlerin anlamını korur.

## 3. Fiyatlandırma

- **F-01** Satış fiyatları **KDV dahil** girilir ve her birim için ayrı tutulur (adet, paket, koli). Ek birimin fiyatı boş bırakılırsa, o birim satışta seçilemez.
- **F-02** Her üründe bir KDV oranı (%0, %1, %10, %20) tanımlıdır. Bu oran yalnızca raporlarda KDV hariç tutarı hesaplamak için kullanılır.
- **F-03** Fiyatı yalnızca yönetici değiştirir. Değişiklik, geçerlilik zamanıyla birlikte fiyat geçmişine yazılır.
- **F-04** Satış kalemi; birim fiyatı, indirimi, KDV oranını ve birim maliyeti satış anındaki değerleriyle **kopyalar** (anlık görüntü). Sonradan yapılan fiyat veya maliyet değişikliği geçmiş satışları etkilemez.
- **F-05** İndirim satır bazında veya fiş bazında, tutar ya da yüzde olarak uygulanabilir. Fiş indirimi satırlara tutarları oranında dağıtılır.
- **F-06** Satış personelinin uygulayabileceği toplam indirim fiş tutarının **%5**'ini aşamaz (Ayar). Daha yüksek indirimi yalnızca yönetici yapar.
- **F-07** Birim fiyatı sıfır olan satış yalnızca yönetici tarafından yapılabilir (ikram, numune).

## 4. Maliyet

- **M-01** Maliyet yöntemi **ağırlıklı ortalamadır**. Birim maliyet temel birim başına tutulur.
- **M-02** Mal kabul onaylandığında:
  `yeni_ort = (eldeki × eski_ort + alınan × alış_birim_maliyeti) / (eldeki + alınan + bedelsiz)`
  Formüldeki `eldeki` değeri 0 veya negatifse `yeni_ort = (alınan × alış_birim_maliyeti) / (alınan + bedelsiz)` olur.
- **M-03** Alış birim maliyeti **KDV dahil** girilir. İşletme KDV mükellefi olsa da v1 kâr raporları KDV dahil fiyat ve KDV dahil maliyetle hesaplanır (tutarlılık için). KDV hariç görünüm raporda ayrıca verilir.
- **M-04** Satışın maliyeti, satış anındaki ortalama maliyettir (F-04). İadede maliyet, iade edilen satış kalemindeki orijinal maliyetle geri alınır.
- **M-05** Sayım ve fire düzeltmeleri güncel ortalama maliyetten değerlenir ve ortalamayı değiştirmez.
- **M-06** Brüt kâr = net satış tutarı (KDV dahil, indirim ve iade düşülmüş, depozito hariç) − satılan malın maliyeti.
- **M-07** Ürünün hiç mal kabulü yoksa maliyeti, açılış içe aktarmasındaki alış fiyatıdır. O da yoksa 0 kabul edilir ve kâr raporunda "maliyetsiz" uyarısı gösterilir.

## 5. Satış

- **S-01** Her satış bir fiştir. Fiş başlığı, kalemler, ödemeler, stok hareketleri, depozito hareketleri, kasa hareketi ve veresiye hareketi **tek veritabanı işleminde** oluşur. Herhangi bir adım başarısız olursa hiçbir kayıt oluşmaz.
- **S-02** Her satışın istemci tarafından üretilen benzersiz bir kimliği (idempotency key) vardır. Aynı kimlikle ikinci gönderim yeni kayıt oluşturmaz, ilk kaydı döner.
- **S-03** Ödemelerin toplamı fiş net toplamına eşit olmalıdır. Nakitte fazla verilen tutar para üstü olarak gösterilir ve kasaya net tutar yazılır.
- **S-04** Veresiye ödeme payı varsa müşteri seçimi zorunludur ve veresiye limiti kontrol edilir (bkz. V-02).
- **S-05** **Stok yetersizliği satışı engellemez.** Satış ekranında uyarı gösterilir ve stok negatife düşebilir. Negatif stoklu ürünler kritik stok raporunda en üstte kırmızı ile listelenir. (Gerekçe: çevrimdışı satış ve tezgâh hızı; bkz. DECISIONS D-009.)
- **S-06** Pasif ürün satılamaz.
- **S-07** Satış, işlemin yapıldığı anda açık olan kasa gününe (kasa oturumu) bağlanır. Açık kasa günü yoksa ilk satış kasa gününü otomatik açar (bkz. K-02).
- **S-08** Satış personeli yalnızca kendi satışlarının ayrıntısını görür. Yönetici tüm satışları görür.

## 6. Damacana ve depozito

- **D-01** Depozitolu bir ürün (dolu damacana), bir **boş kap ürününe** bağlıdır. Boş kap ürünü satılabilir ürün değildir, yalnızca stok takibi yapılır.
- **D-01a** (30.11) D-01'in istisnası: kap/ambalaj ürününe (ör. boş damacana, FARKLI DAMACANA) **satış fiyatı girilirse** ürün siparişe eklenir ve satılır; satışta stoğu düşer, depozito/kap bakiyesi oluşmaz. Fiyatı olmayan kap ürünü yalnızca stok takibindedir. Ürünün türü veya kategorisi tek başına satışı engellemez.
- **D-02** Depozito tutarı, dolu ürünün kartında tanımlıdır (Ayar, ürün bazında).
- **D-03** Dolu damacana satışında satış personeli "Boş getirdi" sayısını girer (varsayılan = satılan adet):
  - Getirilen her boş kap: **boş kap stoğu +1**.
  - Getirilmeyen her kap için müşteriden depozito alınır, depozito satırı fişe eklenir ve müşterinin **kap bakiyesi +1** olur.
  - Müşteri kap bakiyesi fazlası kadar boş getirirse (ör. 2 dolu alıp 3 boş getirirse) fazla kap, müşterinin kap bakiyesinden düşer ve karşılığındaki depozito iade edilir ya da bakiyede alacak olarak bırakılır (D-05).
- **D-04** Depozito **gelir değildir.** Ciro ve kâra dahil edilmez, müşteriye karşı yükümlülük olarak ayrı izlenir. Nakit alınan depozito kasa beklenen tutarına dahildir.
- **D-05** Depozito iadesi: müşteri kabı getirir, kap bakiyesi −1, boş kap stoğu +1 olur. Depozito nakit iade edilir veya veresiye bakiyesinden mahsup edilir.
- **D-06** Kayıtsız (perakende) müşteri kap getirmezse depozito yine alınır. Kap, "Perakende müşteri" hesabında izlenir; iade edildiğinde bu hesaptan düşülür.
- **D-07** Tedarikçiye boş kap iadesi: boş kap stoğu −N (hareket türü: `tedarikci_bos_iade`).
- **D-08** Kırık/kayıp kap: boş kap stoğu −N (fire). Müşteriden kırık kap bildirilirse, depozitosu işletmede kalır ve müşteri kap bakiyesi düşer (hareket türü: `musteri_kap_kaybi`, depozito gelire değil "depozito tahsil edilen kayıp" hesabına yazılır).
- **D-09** Açılış: müşterinin elindeki kap sayısı ve ödenmiş depozito, içe aktarma ile "Açılış" hareketi olarak girilir.

## 7. Veresiye (cari hesap)

- **V-01** Veresiye yalnızca kayıtlı müşteriye verilir.
- **V-02** Müşterinin kredi limiti vardır (0 = limitsiz değil, veresiye kapalı demektir; "Limitsiz" ayrı bir seçenektir). Satış sonrası bakiye limiti aşarsa satış durur. Yönetici onayıyla geçilebilir ve bu olay denetime yazılır.
- **V-03** Bakiye = açılış + veresiye satışlar − tahsilatlar − veresiyeye yapılan iadeler − veresiyeden mahsup edilen depozito iadeleri.
- **V-04** Tahsilat nakit veya POS ile yapılır, kısmi olabilir. Tahsilat fişlere dağıtılmaz; cari hesap tek bakiye olarak izlenir (yaşlandırma için FIFO kabul edilir).
- **V-05** Tahsilatı yönetici ve satış personeli girebilir. Tahsilat iptalini yalnızca yönetici, ters kayıtla yapar.
- **V-06** Yaşlandırma grupları: 0–30, 31–60, 61–90 ve 90+ gün.

## 8. Mal kabul

- **A-01** Depo personeli mal kabul fişini oluşturur: tedarikçi, irsaliye/fatura no, tarih, kalemler (ürün, birim, miktar, bedelsiz miktar).
- **A-02** Kaydedildiği anda stok artar (hareket türü `mal_kabul`). Fiş durumu "Fiyat onayı bekliyor" olur.
- **A-03** Yönetici alış fiyatlarını girip onaylar. Onayla birlikte ortalama maliyet M-02'ye göre güncellenir ve maliyet geçmişine yazılır. Onaylanmamış mal kabul, onaya kadar önceki ortalama maliyeti etkilemez; kâr raporunda "onaysız alış var" uyarısı gösterilir.
- **A-04** Onaylanmış mal kabul değiştirilemez. Hata, "Mal kabul düzeltmesi" (ters kayıt + yeni fiş) ile giderilir.
- **A-05** Bedelsiz miktar stoğa girer, maliyeti sıfırdır ve ortalamayı düşürür.
- **A-06** Dolu damacana mal kabulünde, tedarikçiye verilen boş kap sayısı aynı fişte girilebilir (D-07).
- **A-07** (21.10) Mal kabulde **verilen / alınan ürünler**: kap-ambalaj kalemleri (boş damacana, viyol, tahta palet …) tedarikçiye verildi (stok −) veya tedarikçiden alındı (stok +) olarak girilir. Bu kalemler "kap / ambalaj" ürünüdür: satılmaz, satış stoğuna karışmaz, her biri ayrı izlenir. Listede olmayan kalemi yönetici formdan hemen tanımlayabilir.

## 9. İptal ve iade

- **I-01** **İptal**: Satışın tamamı için yapılır ve yalnızca satışın bağlı olduğu kasa günü kapanmadan mümkündür. Tüm hareketler (stok, ödeme, kasa, veresiye, depozito) ters kayıtla geri alınır. Satış durumu "İptal" olur.
- **I-02** **İade**: Kalem ve miktar seçilerek yapılır. İade edilen miktar, satılan miktardan önceki iadeler düşüldükten sonra kalan miktarı aşamaz.
- **I-03** İade edilen her kalem için durum seçilir: **Sağlam** (stoğa geri döner) veya **Kusurlu** (stoğa girip aynı işlemde fire olarak düşer; raporda iade kaynaklı fire görünür).
- **I-04** Para iadesi varsayılan olarak orijinal ödeme dağılımıyla yapılır: önce veresiye bakiyesinden düşülür, sonra POS, sonra nakit. Yönetici bu dağılımı değiştirebilir.
- **I-05** İptal ve iadede yönetici onayı ve neden zorunludur. v1'de onay, işlemi yöneticinin kendi hesabıyla yapmasıdır. Satış personeli "İade talebi" oluşturabilir; yönetici talebi onaylar.
- **I-06** İade, iadenin yapıldığı günün kasasına yazılır. Orijinal satış gününe dokunulmaz.
- **I-07** İade edilen depozitolu üründe kap iadesi D-05'e göre ayrıca işlenir.

## 10. Stok, fire ve sayım

- **T-01** Güncel stok (`stock_levels`) yalnızca stok hareketlerinden türetilir. Hiçbir kullanıcı ya da API bu tabloya doğrudan yazamaz.
- **T-02** Hareket türleri: `acilis`, `satis`, `satis_iptal`, `iade`, `mal_kabul`, `mal_kabul_duzeltme`, `fire`, `sayim_duzeltme`, `bos_kap_giris`, `bos_kap_cikis`, `tedarikci_bos_iade`, `musteri_kap_kaybi`.
- **T-03** Fire/hasar: ürün, miktar, neden (Kırık, Sızıntı, SKT geçmiş, Kayıp/çalıntı, Diğer) ve not girilir. Depo personeli ve yönetici girebilir. Fire tutarı (maliyetle) yalnızca yöneticiye görünür.
- **T-04** Sayım oturumu:
  1. Yönetici veya depo personeli oturumu açar (tam sayım veya ürün seçerek kısmi sayım). Sistem stoğu anlık görüntü olarak alınır.
  2. Sayılan miktarlar birim seçilerek girilir (ör. 3 koli + 5 adet).
  3. Sayım süresince yapılan satışlar farka yansıtılır: `fark = sayılan − (anlık_görüntü + sayım_süresindeki_hareketler)`. v1'de öneri, sayımın satış dışı saatte yapılmasıdır.
  4. Yönetici farkları onaylar. Her fark için `sayim_duzeltme` hareketi oluşur. Onaylanan sayım kilitlenir.
  5. (21.10) Sayımı depo/sevkiyat personeli veya yönetici girer. Sayım bitince **"Onaya gönder"** denir: girişler kilitlenir ve **fark raporu** (her ürün için sayımdan önceki miktar, güncel sayım, eklenen/çıkarılan adet) yönetime sunulur; rapor kopyalanıp WhatsApp'ta paylaşılabilir.
  6. (21.10) Stok **Ayarlar → Sayım onaylayanlar** listesindeki yöneticilerin hepsi onaylayınca değişir (liste boşsa iki farklı yöneticinin onayı). Şimdilik yalnızca Enes; Ayhan sonra eklenecek (kullanıcı, 21.10). Varsayılan davranış: ilk onay stoğu değiştirmez, aynı yönetici iki kez onaylayamaz. İşletmede tek aktif yönetici varsa tek onay yeterlidir. Yönetici sayımı düzeltme için geri gönderebilir (onaylar silinir) veya iptal edebilir. Onay bekleyen sayım yöneticinin ana sayfasında görünür; onaydaki sayım varken yeni sayım açılamaz. Son onayda fark, sayım sırasındaki satışlar hesaba katılarak yeniden hesaplanır ve tek kez uygulanır.
- **T-05** Kritik stok: ürün kartındaki "kritik seviye" (temel birim) değerinde veya altında olan ürünler uyarı listesine girer. Sistem, son 30 günlük ortalama günlük satış × **7 gün** (Ayar) formülüyle öneri değer gösterir.
- **T-06** Hızlı/yavaş hareket (seçilen dönem, varsayılan 30 gün):
  - Hızlı: satış miktarına göre en üstteki %20'lik dilim.
  - Yavaş: stokta olan, ama satış miktarı en alttaki %20'lik dilimde olan ya da hiç satılmayan ürünler.
  - Stokta kalma süresi: `eldeki / ortalama_günlük_satış`.

## 11. Kasa ve gider

- **K-01** İşletmenin tek kasası vardır (lokasyon başına bir kasa).
- **K-02** Kasa günü (oturum) açılış nakdiyle başlar. Açılış nakdi = önceki kapanıştaki **devreden nakit**. İlk satış veya ilk kasa hareketi, açık gün yoksa günü otomatik açar.
- **K-03** Beklenen nakit hesabı:
  `açılış + nakit satış + nakit veresiye tahsilatı + nakit alınan depozito + kasaya giriş − nakit iade − nakit depozito iadesi − kasadan ödenen gider − kasadan çıkış (bankaya/sahibe)`
- **K-04** Kapanış: sayılan nakit girilir, `fark = sayılan − beklenen` hesaplanır. |fark| > **50 ₺** (Ayar) ise açıklama zorunludur. POS toplamı sistemdeki POS satışları ve tahsilatlarıyla karşılaştırılır; banka slip tutarı girilir, POS farkı da kaydedilir.
- **K-05** Kapanışta "devreden nakit" girilir. Sayılan nakit ile devreden nakit arasındaki tutar, otomatik "kasadan çıkış – gün sonu teslim" hareketi olarak kaydedilir.
- **K-06** Kasa kapanışını yalnızca yönetici yapar. Kapanmış gün değiştirilemez ve yeniden açılamaz. Hata, sonraki güne "Kasa düzeltme" hareketiyle yansıtılır.
- **K-07** Kasa kapalıyken (günün sonunda) yapılan satış, yeni bir kasa gününü açar (K-02).
- **K-08** Çevrimdışı kuyruktan kasa kapandıktan sonra gelen satış, orijinal saatini korur ancak **açık olan (yeni) kasa gününe** yazılır ve "geç senkron" işaretiyle raporlanır.
- **K-09** Gider kaydı: tarih, kategori, tutar, ödeme şekli (Kasa-nakit / Banka-kart), açıklama. Yalnızca kasa-nakit giderler beklenen nakdi etkiler. Gideri yönetici ve personel girer (K-11).
- **K-10** Varsayılan gider kategorileri (22.10 güncel): Personel maaşları, Kira, Araç masrafları, Yakıt, Elektrik/Su/Doğalgaz, Sarf malzeme, Temizlik malzemesi, Yemek, Vergi/SGK, Diğer. Kategoriler yönetici tarafından düzenlenebilir.

## 12. Yetkiler

| İşlem | Yönetici | Satış | Depo | İzleyici |
|---|:-:|:-:|:-:|:-:|
| Satış yapma | ✅ | ✅ | ❌ | ❌ |
| Satış iptali / iade (onay) | ✅ | Talep | ❌ | ❌ |
| Müşteri kartı oluşturma/düzenleme | ✅ | ✅ | ❌ | ❌ |
| Kredi limiti belirleme | ✅ | ❌ | ❌ | ❌ |
| Veresiye tahsilatı | ✅ | ✅ | ❌ | ❌ |
| Ürün/marka/kategori kartı | ✅ | ❌ | ❌ | ❌ |
| Satış fiyatı görme | ✅ | ✅ | ✅ | ✅ |
| Satış fiyatı değiştirme | ✅ | ❌ | ❌ | ❌ |
| Alış fiyatı, maliyet, kâr, stok değeri görme | ✅ | ❌ | ❌ | ❌ |
| Stok miktarı görme | ✅ | ✅ | ✅ | ✅ |
| Mal kabul girişi | ✅ | ❌ | ✅ | ❌ |
| Mal kabul fiyat onayı | ✅ | ❌ | ❌ | ❌ |
| Fire / hasar girişi | ✅ | ❌ | ✅ | ❌ |
| Sayım girişi | ✅ | ❌ | ✅ | ❌ |
| Sayım onayı | ✅ | ❌ | ❌ | ❌ |
| Boş kap hareketleri | ✅ | ✅ (satışta) | ✅ | ❌ |
| Kasa hareketi, gider, kasa kapatma | ✅ | ❌ | ❌ | ❌ |
| Veresiye bakiyelerini görme | ✅ | Seçilen müşteri | ❌ | ❌ |
| Raporlar | Tümü | Kendi satışları, kritik stok, damacana | Stok raporları | Satış miktar/ciro, stok (maliyetsiz) |
| Kullanıcı ve ayar yönetimi | ✅ | ❌ | ❌ | ❌ |
| İşlem geçmişi (denetim) | ✅ | ❌ | ❌ | ❌ |

- **Y-01** Bu yetkiler hem arayüzde hem veritabanında (RLS politikaları ve yetki kontrollü fonksiyonlar) uygulanır. Arayüzde gizlenen bir işlem, API üzerinden de reddedilir.
- **Y-02** Maliyet, alış fiyatı ve kâr içeren tablolar yalnızca yönetici rolüne açıktır.
- **Y-03** Satış personeli, satış ekranında müşteri seçtiğinde yalnızca o müşterinin bakiyesini ve limitini görür.
- **Y-04** İşletmede en az bir aktif yönetici bulunmalıdır. Son yönetici pasife alınamaz ve rolü düşürülemez.

- **R-09** Kullanıcının **unvanı** (ör. "Warehouse and Logistics Executive - Depo ve Sevkiyat Yöneticisi") yalnızca görünüm içindir; menüde ve kullanıcı listesinde adın yanında görünür. Yetkileri rol belirler. Unvanı yalnızca yönetici yazar (Ayarlar → Kullanıcılar → Unvan).

## 13. Denetim kaydı

- **L-01** Denetim kaydı alanları: işletme, kullanıcı, zaman, işlem türü, tablo, kayıt kimliği, önceki değer (JSON), yeni değer (JSON), cihaz/istemci bilgisi.
- **L-02** Denetim tablosuna yalnızca veritabanı fonksiyonları ve tetikleyiciler yazar. Güncelleme ve silme hiçbir rol için mümkün değildir.
- **L-03** Kapsam: satış, iptal, iade, tahsilat, fiyat değişikliği, maliyet değişikliği, mal kabul ve onayı, fire, sayım onayı, kasa hareketleri ve kapanış, limit aşımı onayı, ürün/müşteri kartı değişiklikleri, kullanıcı/rol değişiklikleri, ayar değişiklikleri, içe aktarmalar.

## 14. Çevrimdışı satış

- **C-01** Yalnızca satış (ve satışa eklenen depozito/boş kap bilgisi) çevrimdışı kuyruğa alınabilir.
- **C-02** Çevrimdışı satışta fiyatlar cihazda önbelleğe alınmış son fiyat listesinden alınır. Sunucu, kayıt sırasında fiyatı **yeniden hesaplamaz**; cihazın gönderdiği fiyatı yetki ve indirim kurallarına göre doğrular (F-06). Kural ihlali varsa kayıt "Sorunlu kayıtlar" listesine düşer.
- **C-03** Çevrimdışıyken veresiye yalnızca son bilinen bakiye limiti karşılıyorsa yapılabilir. Sunucuda limit aşılırsa satış yine kaydedilir ve yöneticiye "çevrimdışı limit aşımı" uyarısı gider (satış geri alınmaz, çünkü mal teslim edilmiştir).
- **C-04** Kuyruktaki satış 72 saatten eskiyse, gönderim öncesi kullanıcıya uyarı gösterilir.
- **C-05** Cihazdaki kuyruk, kullanıcı çıkış yapsa bile gönderilene kadar silinmez. Çıkış öncesi "gönderilmemiş N satış var" uyarısı gösterilir.
- **C-06** (25.12) **Bağlantı değerlendirmesi:** bağlantı türü (Wi-Fi, 4G, 5G) ve `navigator.onLine` hiçbir ekranı veya işlemi engellemez; karar sunucudan yanıt gelip gelmediğine göre verilir. Açılamayan sayfa birkaç kez denenir, bağlantı gelince kendiliğinden açılır. "İnternet yok" (BAG-1), "ALKASU sunucusuna ulaşılamıyor" (BAG-2), "Sunucu hatası" ve oturum/yetki hataları ayrı gösterilir. BAG-2 ekranındaki "Teknik hata detayları" kopyalanabilir rapor verir; ad, e-posta, jeton ve kayıt kimliği içermez. Satış yine aynı kimlikle kuyruğa alınır; tekrar gönderim ikinci kayıt açmaz (S-02).

## 15. İçe aktarma

- **E-01** İçe aktarma iki adımlıdır: dosya doğrulama ve önizleme (satır bazında hata/uyarı), ardından onay ile tek işlemde kayıt. Tek satır hatalıysa hiçbir satır kaydedilmez.
- **E-02** Ürün eşleştirme `urun_kodu` ile yapılır. Var olan kod güncellenir, yoksa yeni ürün oluşturulur. Güncelleme fiyat değişikliği içeriyorsa fiyat geçmişine yazılır.
- **E-03** Açılış stoğu ve açılış maliyeti yalnızca ürünün hiç stok hareketi yoksa uygulanır. Aksi halde uyarı verilir ve bu alanlar yok sayılır.
- **E-04** Marka ve kategori adları bulunamazsa otomatik oluşturulur (önizlemede "yeni" olarak işaretlenir).

## 16. Fiyat listeleri ve bayiler

- **F-10** Üç fiyat listesi vardır: **Perakende** (ürün kartındaki fiyat), **Bayi** ve **Palet**. Her müşteri kartında bir fiyat listesi seçilir (varsayılan perakende). Satış ve siparişte o müşterinin listesi uygulanır; listede fiyat yoksa perakende fiyat kullanılır.
- **F-11** Liste fiyatları birim bazındadır (paket/koli/damacana). Palet ayrı bir satış birimi değil, fiyat listesidir: palet müşterisi paket/koli bazında palet fiyatından alır.
- **F-12** Fiyat listesini müşteriye yalnızca yönetici atar; liste fiyatlarını yalnızca yönetici değiştirir. Her değişiklik fiyat geçmişine ve işlem geçmişine yazılır. Excel ile toplu fiyat aktarımında boş hücre mevcut fiyatı silmez.
- **R-01** Bayi, bizden bayi fiyatıyla mal alan bir **müşteridir** (kanal: bayi). Bayinin kendi müşterilerine yaptığı satışlar sistemde izlenmez. Bayinin carisi, depozitolu kapları ve siparişleri normal müşteri gibi izlenir.
- **R-02** Müşteri kanalı: Perakende, Kurumsal, Bayi. Bayi kartında satış bölgeleri ve varsayılan sevkiyat sorumlusu tutulur.

## 17. Siparişler ve teslimat

- **O-01** Sipariş; müşteri, teslim tarihi, adres, not ve kalemlerden (ürün, birim, miktar) oluşur. Fiyatlar sipariş anında müşterinin listesinden alınır; yalnızca yönetici sipariş fiyatını değiştirebilir.
- **O-02** Sipariş stoğu ve cariyi etkilemez. Stok ve cari yalnızca teslimatla değişir.
- **O-03** Sipariş bir kişiye (yönetici, satış veya sevkiyat) atanır. Atama yapılmazsa müşterinin varsayılan sorumlusu atanır. Atamayı yönetici ve satış personeli değiştirebilir.
- **O-04** Siparişi yalnızca **atanan kişi veya yönetici** teslim edildi olarak kapatabilir. Teslimatta gerçek teslim miktarı (sipariş miktarından az olabilir), alınan boş kap ve ödeme şekli (nakit/POS/veresiye) girilir; sipariş otomatik olarak satışa dönüşür (stok düşer, depozito ve cari işlenir).
- **O-05** Teslimatta veresiye limiti aşılırsa teslimat reddedilmez (mal teslim edilmiştir); satış "limit aşımı" olarak işaretlenir ve yöneticinin ana sayfasında uyarı görünür.
- **O-06** Teslim edilmeyen sipariş iptal edilir; iptal nedeni zorunludur. Kapanmış (teslim edilmiş/iptal) sipariş değiştirilemez. Aynı teslimatın tekrar gönderilmesi ikinci satış oluşturmaz.
- **O-07** Sipariş durumları: Açık → Teslim edildi / İptal.
- **O-17** (21.10) Sipariş sorumlusu sipariş bazında başka çalışana devredilebilir (kurumsal ve ev müşterisi farkı yoktur; bayideki sipariş de çalışana alınabilir). Yalnızca o siparişin sorumlusu değişir; müşteri kartı, varsayılan sorumlu ve müşterinin kurumsal/ev niteliği değişmez. Devir kayıt altına alınır; güncel sorumlu sipariş başlığında görünür.
- **O-18** (21.10) Sipariş listesi personel için varsayılan olarak **tüm** siparişleri gösterir; Açık / Teslim edildi / İptal (teslim edilmedi) / Onay bekliyor ile süzülür. Bayi varsayılanı kendi açık teslimatlarıdır.
- **O-19** (21.10) Satışlar ekranı kurumsal, perakende (ev müşterisi + müşterisiz) ve varsa bayi satışlarını ayrı toplar ve genel toplamı gösterir (iptaller hariç, her fiş bir kez). Yönetici tüm satışları, diğer personel yalnızca kendi kaydettiği satışları (teslim ettiği siparişler dahil) görür; "Bugün sattığım" bu listeye götürür.
- **O-20** (21.10) Siparişte **özel fiyat**: personel (yönetici, satış, sevkiyat) sipariş kalemine elle birim fiyat girebilir ("Özel fiyat" düğmesi). Liste fiyatı ayrıca saklanır; siparişte "Özel fiyat · liste …" olarak görünür, denetim kaydına yazılır ve teslimatta satışa aynen geçer. Bayi ve müşteri fiyat değiştiremez. Personel ekranlarında (satış ve sipariş) ürün kartındaki adet yazılabilir ve +10 düğmesi vardır.
- **O-30** (24.11) **Geriye dönük sipariş:** gün içinde uygulamaya girilemeyen siparişler manuel formlardan en fazla **14 gün geriye** tarihle girilebilir. Yetki: yönetici her zaman; satış/sevkiyat personeli yalnızca yöneticinin verdiği **"Geriye dönük kayıt"** yetkisiyle (Ayarlar → Kullanıcılar). Yetkisiz personel bugünden önceki teslim tarihi seçemez (bayi/müşteri zaten seçemez).
- **O-31** (24.11) **Geçmiş tarihli teslimat:** yetkili kişi siparişi en fazla 14 gün önceki bir **teslim zamanıyla** kapatabilir; ileri tarih girilemez. Satış, cari, kap ve stok hareketleri bu tarihle yazılır (raporlar o güne yansır). Nakit/POS tahsilatı para kasaya bugün girdiği için **bugünkü kasaya** yazılır; kasa açılışından önceki tarihli satış "geç kayıt" işaretlenir. Kaydı giren kişi siparişte "Kaydeden" olarak görünür ve işlem geçmişine yazılır.
- **O-32** (24.11) **Başkası adına kapatma:** yetkili kişi başka bir çalışana atanmış siparişi kapatabilir; teslim eden **atanan kişi**, kaydeden giriş yapan kişi olarak yazılır (satış da teslim edenin adına).
- **O-33** (24.11) **Bayi adına kapatma:** bayiye verilmiş bir sipariş, bayi teslim ettiği halde uygulamadan kapatmadıysa yetkili kişi tarafından "‹Bayi› adına teslim edildi" olarak kapatılır (en fazla 14 gün geriye). Teslim eden bayi kullanıcısı (ör. İbrahim), kaydeden giriş yapan kişidir. Bayinin teslimatı bayinin kendi satışı olduğundan (D-054) bizde stok/kasa/cari hareketi oluşmaz.

## 18. Yeni roller

- **R-06** **Sevkiyat** (depo yöneticisi): depo ve satış personelinin tüm yetkilerine sahiptir; kendisine atanan siparişleri teslim edip kapatır. Maliyet ve kâr göremez.
- **R-07** **Bayi**: yalnızca kendi müşteri kartını, carisini, ekstresini, kap bakiyesini, kendisine yapılan satışları ve kendi siparişlerini görür. Sipariş verebilir ve açık siparişini iptal edebilir; fiyat belirleyemez, atama yapamaz, satış yapamaz.
- **R-08** Kullanıcılar kullanıcı adı ve geçici şifreyle oluşturulur; ilk girişte şifre değiştirmek zorunludur. Kullanıcıyı yalnızca yönetici oluşturur ve geçici şifre atar.
- **PF-01** (05.12) **Performans erişimi:** satış performansını (miktar ve ciro) yönetici ve sevkiyat sorumlusu görür. Maliyet, brüt kâr, kâr marjı ve bayi kârlılığını yalnızca yönetici görür. Bayi performansı sekmesi yöneticiye açıktır; yönetici bir personele Ayarlar → Kullanıcılar'dan açıp kapatabilir (bu yetkiyle maliyet/kâr görünmez).
- **PF-02** (05.12) **Dönem ve karşılaştırma:** panolar 7 gün (günlük), 4 hafta (haftalık), 6 ay (aylık) veya özel aralıkla çalışır. Devam eden dönem işaretlidir; önceki dönemle karşılaştırma aynı uzunlukta ve aynı geçen süreyle yapılır, önceki dönemin kaydı eksikse yüzde verilmez.
- **PF-03** (05.12) **Hesap:** ciro KDV dahil satır tutarıdır (indirim düşülmüş, depozito hariç), iptal satış sayılmaz, iade iade tarihinde düşer. Brüt kâr = ciro − satış anındaki maliyet; işletme giderleri dahil olmadığı için net kâr değildir. Maliyeti olmayan ürün 0 maliyetle sayılır ve ekranda uyarılır. Miktar ürünün temel biriminde gösterilir, farklı birimler toplanmaz.

## 19. Konum, tedarikçi ve müşteri ekipmanı

- **G-10** Müşteri ve tedarikçi kartında adres, telefon ve konum (enlem/boylam) tutulur. Konum Google Maps bağlantısı, koordinat veya cihazın bulunduğu konumla girilir; kartta "Haritada aç" ve "Yol tarifi" bağlantıları gösterilir. Siparişte müşterinin konumu teslim edecek kişiye gösterilir.
- **G-11** Müşteri kanalları ekranda **Ev müşterisi**, **Kurumsal** ve **Bayi** olarak gruplanır.
- **G-12** Kurumsal müşterilerde müşterideki **sebil** sayısı ve **damacana/kap** sayısı tutulur. Kap sayısı satış ve iade hareketleriyle kendiliğinden değişir; açılış ve sayım farkını yalnızca yönetici "Kap sayısını düzelt" ile girer. Düzeltme fark hareketi olarak yazılır, geçmiş silinmez, depo stoğunu etkilemez.

## 20. Müşterinin kendi siparişi (internet)

- **W-01** Giriş sayfası sırası (kullanıcı isteği 15.10): 1) en üstte büyük **Hızlı sipariş ver** kartı (üyelik gerekmez), 2) **Kurumsal müşteriyim** (firma hesabı: cep telefonu veya kullanıcı adı + şifre; hesabı olmayan firma bizi arar ya da hızlı sipariş verir), 3) **Ev müşterisiyim** (telefon + şifre; kaydı yoksa sipariş verirken kayıt olur). En altta küçük **Çalışan ve bayi girişi** bağlantısı.
- **W-02** Yeni müşteri tek adımda ad soyad, cep telefonu, şifre, açık adres, isteğe bağlı Google Maps konumu ve ürünleri girer; kayıt ve sipariş birlikte oluşur. Kişisel veriler için onay kutusu yoktur; kısa aydınlatma metni ve tam metne bağlantı gösterilir (§23).
- **W-03** İnternetten kayıt olan müşteri **ev müşterisi** (perakende fiyat) olarak açılır. İlk siparişi **onay bekliyor** durumundadır; personel müşteriyi arayıp onaylar veya reddeder. Onaydan sonra müşterinin siparişleri doğrudan açık olarak düşer.
- **W-04** Müşteri yalnızca kendi kartını, siparişlerini, alımlarını ve ekstresini görür; stok, fiyat geçmişi, bayi/palet fiyatları ve ayarlar kapalıdır. Fiyatı müşteri belirleyemez; sipariş fiyatı sunucuda perakende listesinden alınır.
- **W-05** Müşteri açık siparişini teslimata çıkana (bayiye verilene) kadar değiştirebilir veya iptal edebilir.
- **W-06** Kötüye kullanıma karşı: aynı IP'den saatte en fazla 5, aynı telefondan günde en fazla 5, toplamda saatte en fazla 40 kayıt denemesi (kontrol veritabanında kilitli tek adımda); görünmez bot tuzağı. Aynı telefonla ofiste açılmış bir kart varsa yeni kart ona bağlanmaz, nota yazılır (başkası adına kayıt riski).
- **W-08** Müşteri sipariş ekranı (hızlı sipariş ve kayıtlı müşteri aynı ekran): ürünler bölümlere ayrılır — önce markalar ("Gürpınar çeşitleri" vb., en çok ürünü olan önce), sonra son 60 günün **çok satanları**, sonra markasız ürünler kategoriye göre. Kartta fotoğraf, ad, birim, fiyat ve "+" vardır; seçim alttaki sabit çubukta özetlenir, "Sepeti onayla" ile sepet + adres adımına geçilir.
- **W-09** Ürün fotoğrafını yalnızca yönetici yükler (Ürünler → ürün → Fotoğraf); tarayıcıda en fazla 600 px webp'ye küçültülür. Fotoğraf yoksa markanın renginde sade bir çizim gösterilir (logo çizilmez). Ürün listesinde her satırın en sağındaki küçük düğmeyle de yapılır: görsel yoksa kesik çizgili **+** simgesi doğrudan dosya seçtirir; varsa renkli görsel simgesi önizleme penceresini açar (**Değiştir / Kaldır**). Liste hiçbir fotoğraf indirmez; önizleme yalnızca pencere açılınca yüklenir (hız).
- **W-10** Genel amaçlı markalar ("Envanter" gibi) mağazada bölüm açmaz; ürünleri kategoriye göre listelenir (`brands.show_in_shop`).
- **W-11** **Mağaza düzeni** (yalnızca yönetici — Enes, Ayhan): Ürünler → Mağaza düzeni (ana sayfada da kısayol). Müşterinin gördüğü ekranın aynısı açılır; ürüne basılı tutulur (ya da dokunulur): **kaldır** (müşteri görmez, "Gizlenenler"den geri getirilir), **yerine başka ürün koy** (seçilen ürün aynı yere, gerekirse başka markadan, gelir; eskisi gizlenir), **yer değiştir** (ikinci ürüne dokunulur), **sola/sağa taşı**, **otomatik yerine döndür**. Değişiklik anında müşteriye yansır ve işlem geçmişine yazılır. "Çok satanlar" otomatiktir.
- **W-12** Mağaza düzeninde **bölümlerin sırası** da değiştirilir: her bölüm başlığındaki ↑ ↓ ile (marka grupları, "Çok satanlar", kategoriler). Elle sıralanan bölümler önce, sırası verilmeyen (yeni eklenen) bölümler otomatik sırada arkaya gelir. İlk sıra (kullanıcı isteği 10.10): Gürpınar, Fuska, Çok satanlar, Beypazarı, Pompa, Sarf, Tüp, Kızılay.
- **W-13** Satış ekranı ve sipariş oluşturmada ürünler müşteri ekranındaki gibi **marka bölümleri ve görselli kartlarla** seçilir (+ / −, altta sepet çubuğu). Bölümler ve sıra Mağaza düzeninden gelir; müşteriden gizlenen ürünler personelde yine görünür. Fiyat seçili müşterinin fiyatıdır (özel > liste > perakende); satış kartında stok yazar. Arama kutusu ve barkod okutma aynen çalışır.
- **W-07** Şifresini unutan müşteriye yönetici Ayarlar'dan geçici şifre verir (SMS altyapısı yok).

## 21. Bayiye verilen siparişler ve rota

- **O-08** Ev müşterisi siparişi personel tarafından **elle** Gürpınar veya Fuska bayisine verilir. Bir sipariş ya personele ya bayiye atanır.
- **O-09** Bayi, kendisine verilen siparişin müşterisini (ad, telefon, adres, konum) ve kalemlerini görür; "Teslim edildi" ile kapatır veya nedeniyle "geri bırakır". Bayinin teslimatı **bayinin kendi satışıdır**: bizim stok, kasa ve cari etkilenmez; yalnızca teslim kaydı tutulur.
- **O-10** Bayiye verilmiş sipariş bizden satışa dönüştürülemez; önce bayi ataması kaldırılmalıdır.
- **O-11** Rota: açık siparişler (seçilen gün ve gecikmiş olanlar) başlangıç noktasından en kısa sıraya dizilir. Personel için başlangıç depo konumu (Ayarlar), bayi için kendi depo konumudur (Hesabım). Konumu olmayan siparişler ayrıca listelenir. Kaydedilen sıra, sipariş listesinde "Bana atanan" / "Teslimatlarım" görünümünde kullanılır.
- **O-12** Bayiye yalnızca **ev müşterisi** siparişi verilebilir; bir bayinin bizden alım siparişi başka bayiye verilemez. Bayi kendi kartının adını değiştiremez (yalnızca depo adresi ve konumu). İnternet müşterisi personele/bayiye, personel müşteriye çevrilemez.

## 22. Bayinin müşterileri ve sipariş girişi

- **O-13** Bayi kendi müşteri listesini tutar (Müşterilerim): ad, telefon, adres, konum, not. Bu kartları yalnızca o bayi ve merkez personeli görür; diğer bayi göremez. Bayi müşterisi ev müşterisidir (perakende, veresiyesiz).
- **O-14** Bayi kendi müşterisine **kendisi teslim edecekse** sipariş onaysız açılır ve doğrudan bayinin teslimat listesine düşer (bayinin kendi satışı; bizim stok/kasa/cari etkilenmez).
- **O-15** Bayinin **başka bir bayiye** veya **merkeze** (Hüseyin / dağıtım) açtığı sipariş ile **bayinin bizden kendi alımı** "onay bekliyor" olarak düşer. Onaylayan: yönetici, satış veya sevkiyat (Enes, Ayhan, Hüseyin, Selin). Onaylanınca sipariş talep edilen bayiye geçer; hedef bayi siparişi onaydan önce görmez.
- **O-16** Bayi, kendi müşterisinin siparişini başka bayi teslimata almadıkça düzenleyip iptal edebilir.
- **F-13** Kurumsal firmalara **özel fiyat** tanımlanabilir (mesafeye göre farklı). Fiyat önceliği: firmaya özel fiyat > müşterinin fiyat listesi (bayi/palet) > perakende. Satış ekranı ve sipariş firmanın özel fiyatını otomatik getirir; satış personeli farklı fiyat giremez. Özel fiyatı yalnızca yönetici girer/kaldırır (müşteri kartı → Firmaya özel fiyatlar); her değişiklik işlem geçmişine yazılır. Satış personeli özel fiyatları görür, depo personeli görmez.
- **F-14** (21.10) **Gel al ve eve teslim fiyatı ayrıdır.** Ürün kartındaki fiyat **gel al** (dükkân) fiyatıdır; satış ekranında ev müşterisi bunu öder. Ev müşterisinin **tüm siparişlerinde** (müşterinin kendisi, "Hızlı sipariş", personel, bayi) **Eve teslim** listesi uygulanır; listede fiyat yoksa gel al + 40 TL. Müşteriye gösterilen her ekran (mağaza, Hızlı sipariş) yalnızca eve teslim fiyatını gösterir; gel al fiyatı görünmez.
- **F-15** (21.10) **Kurumsal** kartlar kurumsal listededir (kanal kurumsal yapılınca otomatik). Kurumsal liste fiyatı yoksa gel al × 1,5 uygulanır (ör. damacana 80 → 120, 19 L pet 100 → 150); hem siparişte hem dükkânda. Firmaya özel (anlaşmalı) fiyat girilmişse o geçer (F-13); anlaşmalı fiyatlar yönetimce elle güncellenir.
- **F-16** (21.10) **Depozito:** eve teslim siparişinde ürünün "eve teslim depozitosu" (19 L damacana 240 TL), dükkânda ve kurumsal teslimatta normal depozito (220 TL). Tüp depozitoları değişmedi. Fiyat listeleri ekranında Gel al / Eve teslim / Kurumsal / Bayi / Palet sütunları vardır; boş hücrede uygulanacak fiyat soluk yazılır.

## 23. Kişisel veriler (KVKK)

- **K-01** Tam **Müşteri Aydınlatma Metni** herkese açık `/kvkk` sayfasındadır; giriş, sipariş, Hesabım ve müşteri kartlarından bağlantı verilir. Metin sürümlüdür (`KVKK_VERSION`); metin değişirse sürüm de değişir.
- **K-02** Aydınlatma için **rıza istenmez**. İnternet kaydında kısa aydınlatma gösterilir ve hangi sürümün ne zaman gösterildiği kayda yazılır. Sipariş için zorunlu bilgiler kampanya izninden ayrıdır.
- **K-03** **Kampanya (ticari ileti) izni** isteğe bağlıdır, varsayılan işaretsizdir, sipariş vermenin şartı değildir. Müşteri Hesabım'dan verir/geri çeker; telefonla bildirirse personel müşteri kartından işler. İzin ve ret zamanıyla birlikte tutulur. Toplu kampanya gönderimi başlamadan önce İYS kaydı yapılmalıdır (izinsiz müşteriye kampanya gönderilmez).
- **K-04** Personel veya bayi müşteri kartı açarken "müşteriyi bilgilendirdim" kutusunu işaretlerse ilk iletişimde aydınlatma yapıldığı kaydedilir; sonradan müşteri kartındaki KVKK bölümünden de kaydedilebilir. Bu bir rıza değil, bilgilendirme kaydıdır.
- **K-05** Cihaz konumu yalnızca müşteri "Konumumu kullan" düğmesine bastığında, açıklamasıyla birlikte, bir kez istenir. Konum zorunlu değildir; adres yazmak ve Google Maps bağlantısı yapıştırmak yeterlidir.
- **K-06** KVKK kayıtları (aydınlatma, kampanya izni/ret) **değiştirilemez ve silinemez**. Görme: yönetici ve satış tümünü, bayi kendi müşterilerini, müşteri kendisini. Depo personeli görmez.
- **K-07** Gürpınar ve Fuska bayileri **bağımsız işletmedir**: müşterinin teslimat için gereken verileri (ad, telefon, adres, konum, sipariş) bayiye aktarılır; bayi yalnızca kendisine verilen sipariş ve kendi müşterilerini görür (O-09, O-13).

## 24. Bayi listesi gizliliği ve sevkiyat yönlendirme (10.10.2026)

- **G-13** Bayiler merkezin müşteri listesini göremez. Bir bayi, bir müşteriyi yalnızca o müşterinin siparişi kendisine yönlendirildiğinde (sipariş üzerinden) görür.
- **G-14** Merkez (yönetici dahil) bayinin müşteri listesini görür ama bayiye ait bir kartı **doğrudan değiştiremez**. Değişiklik "öneri" olarak bayiye gider; bayi onaylarsa uygulanır, reddederse uygulanmaz. Önerilmeyen alanlar olduğu gibi kalır. Bir müşteri için aynı anda tek bekleyen öneri olur.
- **G-15** Merkez bayinin listesine müşteri ekleyebilir; yeni müşteri de bayinin onayına sunulur, bayi onaylamadan listeye girmez. Öneriyi gönderen (yönetici herhangi birini) bekleyen öneriyi geri çekebilir. Bayi bekleyen önerileri ana sayfasında ve Müşterilerim'de görür.
- **G-16** **Özel yönlendirme** — bayinin kendi müşterisinin sevkiyatını depoya veya başka bayiye almak, kurumsal/bayi müşterisinin siparişini bir bayiye vermek — yalnızca **sevkiyat sorumlusu (Hüseyin)** ve yönetici tarafından yapılır; **gerekçe zorunludur**. Ev müşterisi siparişini bayiye vermek/geri almak normal yönlendirmedir (satış personeli de yapar).
- **G-17** Her yönlendirme (normal ve özel) kaydedilir; kayıt değiştirilemez ve silinemez. Kayıtları ve gerekçeleri yalnızca yöneticiler (Ayhan, Enes) görür: Siparişler → Yönlendirmeler ve sipariş sayfasındaki "Yönlendirme geçmişi".

## 25. Rapor gizliliği (10.10.2026)

- **G-18** **Bugünkü** satış tutarı, fiş sayısı, nakit/POS ve **bugünkü veresiye satışı** tüm personelin ana sayfasında görünür. **Brüt kâr**, **günlük/haftalık/aylık satış raporları**, ürün kârlılığı, toplam veresiye alacağı ve veresiye (alacak yaşlandırma) raporu **yalnızca yöneticiye** (Ayhan, Enes) açıktır. İzleyici rolü artık Raporlar'ı görmez. Satış personeli, satış anında limit kontrolü için müşterinin kendi bakiyesini görmeye devam eder.
- **G-19** Bayi yalnızca kendi bilgisini görür: kendi bayi kartı, cari bakiyesi, kendi müşterileri ve kendisine yönlendirilen siparişler. Merkezin satışları, raporları, diğer bayi ve kullanıcılar kapalıdır (İbrahim → Sağlam Ticaret, Hüseyin Yıldız → Yıldız Ticaret).

## 26. Depozito senaryoları (10.10.2026)

- **D-07** Satış ve teslimat ekranında her depozitolu ürün için "Verilen dolu" ve "Getirilen boş" girilir (± düğmeleri, elle yazma, "Boş yok" / "Hepsi değişim" kısayolları). Fark kadar depozito satılır ya da iade edilir. Örnekler:
  - Müşteri 1 boşla 2 dolu alır → 2 × 80 + 1 × 220 = 380 ₺; müşteride 1 kap görünür. Boşu yoksa 1 dolu = 80 + 220 = 300 ₺.
  - Bayi 20 boş bırakıp 30 dolu alır → 10 depozito satılır; veresiye seçilirse bayinin carisine yazılır, bayide 10 kap görünür.
  - Bayi 30 boş getirip 20 dolu alır → 10 kabın ödediği depozito iade edilir. İade ürün tutarını aşarsa **ödeme alınmaz, fark bayinin carisine alacak ("depozito mahsup") yazılır**. Fiş iptal edilirse cari ve kap sayısı geri döner.
  - Müşterinin elinde kayıtlı kap yoksa fazla boş kabul edilmez (yanlış iade önlenir); eski kaplar yönetici tarafından müşteri kartındaki "Elindeki kap" düzeltmesiyle girilir.

## 27. Abone listesi ve müşteri durum raporu (19.10.2026)

- **M-20** Eski sistemin abone listesi (Excel) yönetici tarafından **Müşteriler → Abone listesi yükle** ile aktarılır. Önce kontrol edilir, sonra onayla yazılır. Eşleştirme abone numarasıyladır; aynı dosya tekrar yüklenirse kart güncellenir, çift kayıt açılmaz. Abone numarası olmayan elle açılmış kart sırasıyla telefonla, adla (büyük/küçük harf ve boşluk farkı yok sayılır) ya da adın başıyla ("Hanlog" → "Hanlog Taşımacılık") eşleşirse — yalnızca tek aday varsa — o karta bağlanır. Yeni kartın kodu `A` + abone no.
- **M-21** Aktarılan bilgiler: tür (ev/işyeri), kurumsal tipi (kanal), adres, ilçe, adres tarifi, saha/bölge, kullandığı marka, tercih ettiği ürün, 5 telefona kadar (sahte/boş numaralar atılır), konum (0,0 atılır), kayıt tarihi, eski sistemdeki son alım, sipariş sayısı, toplam satış ve alım aralığı. Elle girilmiş ad/telefon/adres korunur.
- **M-22** Eski sistemin borç bakiyesi kullanıcı kararıyla (19.10) cariye **açılış bakiyesi** olarak işlenir (bir kez; tekrar çalıştırılırsa yeni kayıt açılmaz). Yönetici müşteri kartındaki **Açılış bakiyesi** bölümünden tutarı düzeltir veya sıfırlar; cari kaydı silinmez, fark yeni bir açılış satırı olarak ekstreye eklenir ve işlem geçmişine yazılır.
- **M-23** Durum: son alım = eski sistemdeki son alım ile ALKASU'daki son satıştan yenisi. Alışılmış aralık = eski sistemin alım periyodu, yoksa ALKASU'daki satışlardan (en az 3 satış), yoksa 30 gün (7–90 gün arasında sınırlanır). **Aktif** = son 30 günde alım (eski sistemle aynı tanım).
- **M-24** Bölümler: Açık siparişi var · Düzenli (aralık dolmadı) · **Sırası geldi** (aralık doldu, 2 katını ve 90 günü geçmedi) · **Gecikti** (90 güne kadar) · Geri kazan (3–12 ay) · Uyuyan (1 yıl+) · Hiç almamış. **Bugün aranacak** = sırası gelen + geciken, ertelenmemiş; önce çok alım yapmış ve çok gecikmiş olanlar.
- **M-25** Aranan müşteriye sonuç yazılır: Sipariş verdi (sipariş ekranı açılır, 7 gün aranmaz) · Sonra arayın (seçilen gün, varsayılan 3 gün) · Ulaşılamadı (ertesi gün) · Şimdilik istemiyor (60 gün) · Yanlış numara (1 yıl). Arama kayıtları değiştirilemez; raporda kişi başı bugünkü/7 günlük arama ve sipariş sayısı (arama tablosu) görünür.
- **M-26** Personel (yönetici, satış, sevkiyat) yalnızca **bizim** müşterilerimizi görür ve arar; bayiye ait müşteriler bayinin kendi raporundadır (Müşterilerim → Durum raporu). Tutar ve eski borç yalnızca yöneticiye görünür. Müşteri listesi binlerce kayıt için sunucuda aranır ve 100'erli sayfalanır; toplam alacak yalnızca yöneticiye.
- **M-27** Müşteri listesinde ve durum raporunda **Mesaj** düğmesi: personel (yönetici, satış, sevkiyat) iki hazır taslaktan birini seçer — Taslak 1 Tanıtım, Taslak 2 Tekrar sipariş hatırlatma — ve müşterinin cep numarasıyla telefonda **WhatsApp** veya **SMS** uygulaması taslak yazılı açılır; mesajı personel kendi telefonundan gönderir (toplu/otomatik gönderim yok). Her açılış kayıt altına alınır (kim, hangi taslak, hangi kanal, ne zaman; değiştirilemez) ve listede son mesaj tarihi görünür. Kampanya mesajı istemediğini bildiren ev müşterisine mesaj açılmaz; izni olmayan ev müşterisi için uyarı gösterilir (ticari ileti onayı). Sabit hat numaralarına mesaj açılmaz.
- **M-28** Sipariş ekranında müşteri araması **sunucuda** yapılır (personel): ad, kod ve telefon (en az 4 rakam) içinde; Türkçe büyük/küçük harf (I/İ/ı/i), şapkalı harf, noktalama ve fazla boşluk yok sayılır. Sorgudaki her kelime adda herhangi bir sırada geçmeli; "Y.K." / "yk" gibi bitişik yazım ve baş harfler ("TJK" → Türkiye Jokey Kulübü) de eşleşir. Sıra: tam ad/kod ("Tam eşleşme" etiketi) → adla başlayan → kelime başı/baş harf → içeren; en fazla 10 sonuç, fazlası varsa "aramayı daraltın" uyarısı. Sonuçta kod ve adres de gösterilir; seçim her zaman kullanıcı tıklamasıyla yapılır (otomatik seçim yok). Bayinin kendi müşteri listesinde aynı kurallar tarayıcıda uygulanır.
- **M-29** (18.11) **Satış ekranında da** müşteri araması sunucuda yapılır (M-28 kuralları); tüm müşteri listesi, bakiyeler ve kap listesi sayfaya yüklenmez. Seçilen müşterinin bakiyesi, kap bakiyesi, özel fiyatı ve özel depozitosu seçim anında gelir. Bağlantı yokken son seçilen 60 müşteride aranır. Sipariş ve satış aramasında **bayi kartları eşleştiğinde her zaman en üstte** ve "BAYİ" etiketiyle gösterilir; bayi kartı resmî unvanı, bayi kullanıcısının adı ve kullanıcı adıyla da bulunur (ör. "Hüseyin Yıldız" → Yıldız Ticaret). Bir ev/kurumsal kartın adındaki tüm kelimeler (3+ harf) bir bayinin adında/kullanıcısında geçiyorsa veya telefonu bir bayiyle aynıysa "Bayi kartı olabilir: …" uyarısı gösterilir; kart otomatik değiştirilmez/birleştirilmez. Personel ana sayfasında "Yeni satış" (dükkân) ve "Yeni sipariş" ayrı düğmelerdir.
- **M-30** (24.11) Ana sayfanın sağ üstünde **Paylaş** düğmesi: herkese açık sipariş/kayıt bağlantısı (/siparis-ver) WhatsApp, Instagram (telefonun paylaşım menüsüyle; yoksa bağlantı kopyalanıp Instagram açılır), SMS ile gönderilir veya kopyalanır.

## 28. Fatura hazırlama (Logo İşbaşı bağlantısı öncesi, 19.10.2026)

- **F-20** Müşteri kartında **Fatura bilgileri**: resmî unvan, VKN/TCKN, vergi dairesi, il, ilçe, fatura adresi, e-posta. VKN (10 hane) ve TCKN (11 hane) doğrulama hanesiyle kontrol edilir; geçersiz numara kaydedilmez. Personel girer; bayiye ait kartlar hariç. Müşteriler → "Vergi no eksik" kurumsal kartları listeler.
- **F-21** Fatura **tamamlanmış satıştan** hazırlanır (teslim edilen sipariş de satışa dönüşür). Yalnızca yönetici. Satış detayında "Faturayı hazırla" önizlemeyi açar, "Taslak olarak kaydet" fatura kaydı oluşturur.
- **F-22** Fiyatlar KDV dahildir: satır KDV hariç = satır tutarı × 100 / (100 + oran), 2 haneye yuvarlanır; KDV = fark. Toplamlar oran bazında gösterilir. İndirimler satır tutarına dahildir. Depozito mali müşavir kararına kadar faturaya eklenmez (uyarı gösterilir). Müşterisiz satış "nihai tüketici" adına hazırlanır (Logo dokümanıyla doğrulanacak).
- **F-23** Durumlar: **Taslak** (eksik olabilir) → **Gönderime hazır** (kırmızı eksik yokken) → [Logo bağlantısıyla] Gönderiliyor → Logo'da → Resmîleşti; ya da Hatalı; her aşamada **İptal** (neden zorunlu; yalnızca ALKASU kaydı). Kullanıcı Logo'ya ait durumlara geçiremez.
- **F-24** **Mükerrer fatura engeli**: bir satışın iptal edilmemiş tek fatura kaydı olabilir (veritabanı tekil indeksi + satır kilidi; çift tık ve iki sekme güvenli). Kayıt iptal edilirse satış yeniden faturalanabilir.
- **F-25** Her işlem fatura geçmişine (değiştirilemez) yazılır; gizli erişim bilgisi yazılmaz. ALKASU'nun F-numarası iç numaradır; resmî fatura numarası ve ETTN Logo'dan gelecek.
- **F-26** "Logo'ya gönder" Logo İşbaşı API dokümanı ve test ortamı netleşene kadar **kapalıdır**. Gönderim yalnızca sunucudan, kullanıcı onayıyla ve önce test ortamında yapılacak; otomatik gönderim kapalı kalacak.
- **F-27** Logo İşbaşı API dokümanı alındı (20.10, `swagger` v1): tek hesaplı giriş (API anahtarı + İşbaşı yönetici e-posta/şifre → erişim anahtarı + tenantId). Fatura `invoices/integrationInvoices` ile oluşturulur; e-Fatura/e-Arşiv ayrımını Logo carinin mükellefiyetine göre yapar. Cari kodu gönderilirse mevcut cariye yazılır, **bulunamazsa İşbaşı yeni cari açar**. Aylık kota 3000 okuma / 7000 yazma. API'de mükerrer gönderim koruması yoktur: ALKASU her faturanın açıklamasına kendi numarasını yazar ve tekrar göndermeden önce İşbaşı'nda arar. Belirsiz (Logo'ya sorulacak): oluşturulan fatura GİB'e hemen mi gider, taslak mı kalır; bizim hesabımız için test ortamı; kuruşlu fiyat/miktar.
- **F-28** **İşbaşı cari eşleştirme** (yalnızca yönetici, Müşteriler → İşbaşı eşleştirme): İşbaşı müşteri listesi yapıştırılır veya .xlsx yüklenir. Eşleşme sırası: İşbaşı kodu (zaten bağlı) → vergi no (**kesin**, hazır seçili) → telefon / unvan benzerliği (**olası**, onay gerekir; bireysellerde yalnızca tam ad). Onaylanınca kartta İşbaşı cari kodu saklanır ve **yalnızca boş** fatura alanları (VKN, vergi dairesi, unvan, il, ilçe, adres, e-posta) doldurulur; dolu bilgi ve bakiye değiştirilmez, farklı VKN uyarı olarak gösterilir. Bir kod tek karta bağlanır. Liste kod deposuna konmaz.
- **F-29** Logo bağlantısı kurulana kadar fatura İşbaşı ekranından elle kesilirse, yönetici fatura kaydında **"İşbaşı’nda kestim"** ile resmî fatura numarasını girer; kayıt "Resmîleşti" olur ve satış faturalı sayılır. Aynı numara iki satışa işlenemez; işaretlenen kayıt buradan iptal edilemez (iptal/iade İşbaşı'nda). ALKASU hiçbir yere gönderim yapmaz.
- **F-30** Müşteri kartında **Fatura yöntemi**: *Sevkiyat başına* (varsayılan; her teslimat ayrı faturalanır) veya *Aylık toplu* (ay içindeki teslimatlar tek faturada birleşir). Yöntemi yalnızca yönetici değiştirir; değişiklik işlem geçmişine yazılır. Miktar kuralı sabit değildir; müşterinin yöntemi esastır.
- **F-31** "Teslimat" = tamamlanmış satış: teslim edilen sipariş (sipariş teslimatı teslim edilen miktarla satışa dönüşür) veya müşteriye dükkân satışı. Fatura satırları **teslim edilen miktar − iade edilen miktar** ile hesaplanır; siparişte olup teslim edilmeyen miktar faturalanmaz.
- **F-32** **Aylık toplu** (Faturalar → Aylık toplu): aylık müşterilerin seçilen aydaki faturalanmamış teslimatları müşteri bazında listelenir; seçilenler kontrol ekranında (alıcı, ürün, miktar, fiyat, KDV, eksikler, teslimat listesi) gösterilir, onaylanınca tek fatura taslağı oluşur. Aynı ürün + birim + birim fiyat + KDV oranı tek satırda birleşir. Yalnızca **aynı müşterinin** ve **aynı ayın** teslimatları birleşir; sevkiyat başına müşteriye toplu fatura açılamaz. Bekleyen geçmiş aylar ayrıca gösterilir.
- **F-33** Her fatura kaydı içerdiği teslimatları saklar (satış no, sipariş no, tarih); fatura ve satış ekranlarından karşılıklı izlenir. Bağlantı kaydı silinmez/değiştirilmez.
- **F-34** **Mükerrer engeli**: bir teslimat yalnızca bir geçerli (iptal edilmemiş) faturada bulunabilir; veritabanı tekil indeksi + satır kilidi ile korunur (çift tık, iki sekme, aylık + tek fatura çakışması dahil). Fatura kaydı iptal edilince teslimatları yeniden faturalanabilir; bağlantı geçmişte kalır.
- **F-35** **Ayrı fatura eşiği** (isteğe bağlı, varsayılan kapalı): girilirse, aylık müşterinin bu miktarı (satış birimi toplamı) aşan teslimatı aylık faturaya otomatik seçilmez, "Eşik üstü" işaretlenir ve ayrı faturalanır. Kullanıcı seçimi değiştirebilir.
- **F-36** Fatura oluşturmak yalnızca ALKASU'da taslak açar; Logo'ya/GİB'e hiçbir şey gönderilmez (F-26). Canlı gönderim yalnızca kullanıcı onayıyla ve önce test ortamında yapılacak.
- **F-37** (18.11) **Müşteriye özel depozito:** yönetici bir müşteri (ör. bayi) için depozitolu ürünün kap başına depozitosunu ayrıca belirleyebilir (müşteri kartı → Firmaya özel fiyatlar → Özel depozito). Öncelik: müşteriye özel depozito > eve teslim depozitosu (F-16) > ürün kartındaki depozito. Satış ekranı, sipariş teslimi ve sunucu aynı tutarı kullanır; daha önce alınmış depozitoların iadesi alındığı tutardan yapılır (D-07). Her değişiklik işlem geçmişine yazılır.
- **F-38** (24.11) **Özel fiyat ekranı** (müşteri kartı → "Özel fiyatları düzenle"): fiyatlı tüm ürünler tek tabloda; normal fiyat (müşterinin listesi), özel fiyat hücresi ve fark (TL / %) görünür. Arama, marka süzgeci, "yalnızca özel fiyatlılar". Toplu işlem: seçili ya da görünen ürünlere "normal fiyattan X TL / %X düşük" uygula, temizle; başka bir bayi/kurumsal müşterinin fiyatlarını kopyala; bayi/kurumsal kartlar arasında hızlı geçiş. Değişiklikler "Kaydet" ile tek seferde yazılır (hepsi ya da hiçbiri); her değişiklik işlem geçmişine yazılır. Boş hücre = özel fiyat yok (normal fiyat geçer).
- **F-39** (24.11) **Özel fiyat yetkisi:** yönetici her zaman; satış/sevkiyat personeli yöneticinin verdiği "Özel fiyat" yetkisiyle (Ayarlar → Kullanıcılar) özel fiyat girer ve günceller. Özel depozito yalnızca yöneticidedir.
- **F-40** (24.11) **Depozitosuz kap:** müşteriye fazladan kap bırakılıp bir sonraki teslimatta geri alınacaksa, satış ya da teslimatta müşteride kalan kaplardan istenen kadarı **depozitosuz (0 TL)** bırakılabilir (yönetici veya özel fiyat yetkilisi). Kaplar müşterinin kap bakiyesine yazılır (stok takibi), depozito alınmaz; ürün faturası değişmez (depozito faturaya girmez). Kaplar geri gelince **önce depozitosuz kaplar düşülür ve iade 0 TL** olur; kalanların iadesi ödenen depozitodan orantılıdır (D-07). Satış iptalinde depozitosuz sayı da geri alınır.
- **F-41** (24.11) **Pasif ürün:** pasif ürün satış, sipariş, mağaza ve özel fiyat ekranlarında görünmez; Ürünler listesinde gizlidir ama sayısı ve 'Pasif ürünler dahil göster' bağlantısı görünür, aramada rozetle bulunur. Yeni ürün her zaman aktif oluşturulur; pasife alma yalnızca var olan üründe. Ürünü pasife alma / aktif yapma: yönetici veya özel fiyat yetkilisi (Ürünler listesindeki düğme, işlem geçmişine yazılır). Özel fiyat ekranında fiyatlı birimler, özel fiyatı olan birimler ve hiç fiyatı olmayan ürünün ana birimi listelenir.
- **F-42** (24.11) **Ürün kartı düzenleme:** ürünün adı, birimleri, satış fiyatları, KDV ve barkodu yönetici veya **ürün düzenleme yetkisi** verilmiş satış/sevkiyat personeli tarafından değiştirilir (Ayarlar → Kullanıcılar → 'Ürün düzenleme'). Stok kartındaki 'Ürün bilgilerini düzenle' düğmesiyle ya da Ürünler listesinden açılır. Fiyat değişikliği fiyat geçmişine, yetki değişikliği işlem geçmişine yazılır.
- **Y-10** (30.11) **Geçici stok yetkisi:** kişiye özel ve bitiş tarihli; sahibi stok sayımını kurucu onayı beklemeden onaylayıp stoğa işler. Hüseyin: 30.04.2027 gün sonuna kadar.
- **Y-11** (30.11) **Fiyat onayı:** yönetici olmayan ürün düzenleyici ürün ekleyebilir; satış fiyatı değişikliği kurucu (yönetici) onayına gider ve onaylanana kadar mevcut fiyat geçerlidir. Ekranda "Yaptığınız işlem Kurucu onayına gönderilmiştir." gösterilir. Onay yeni fiyatı yürürlüğe koyar, ret mevcut fiyatı korur; aynı istek iki kez uygulanamaz.
- **Y-12** (30.11) **Geçici geçmiş kayıt yetkisi:** kişiye özel ve bitiş tarihli; sahibi cari açılış bakiyesini ve müşteri kap bakiyesini düzeltebilir. Düzeltme yeni satır olarak eklenir, eski/yeni değer işlem geçmişinde saklanır. Hüseyin: 30.04.2027 gün sonuna kadar.
- **Y-12a** (30.11) Geçici geçmiş kayıt yetkisi müşterinin **güncel bakiyesini** de düzeltir (bugünkü borç verilen tutara getirilir; fark "Bakiye düzeltmesi" satırı).
- **Y-13** (30.11) **Firmaya özel fiyat onayı:** yönetici dışındakilerin özel fiyat değişikliği kurucu onayına gider; onaylanana kadar mevcut özel fiyat geçerlidir.
- **Y-14** (30.11) **Kişiye özel kapalı alan:** Kurucu bir kullanıcının Kasa ve/veya Raporlar alanını rolünden bağımsız kapatabilir. Kapalı alanın menüsü ve bağlantıları görünmez; adres çubuğundan girilirse ana sayfaya döner; veritabanı işlemleri de reddedilir. Kullanıcının satış, tahsilat ve gider kaydı gibi günlük işleri kasaya yazılmaya devam eder. Şu an Hüseyin'e uygulanır.
- **S-20** (04.12) **Satış listesi filtreleri:** satışlar müşteri/firma adıyla (Türkçe karakter ve büyük/küçük harf fark etmeksizin, tüm kelimeler) veya tek müşteri seçilerek, tarih ve satış türüyle birlikte süzülür. Toplamlar ve fiş sayıları filtrelerin tamamına göre hesaplanır, sayfadaki kayıtlarla sınırlı değildir. Personel yalnızca kendi kaydettiği satışları görür (değişmedi).
- **S-21** (04.12) **Sipariş listesi filtreleri:** personel siparişleri müşteri/firma, teslim tarihi aralığı, durum ve teslim edenle birlikte süzer; tüm kayıtlar sayfalanır.
- **N-01** (04.12) **Geri dönüş:** her alt ekranda başlığın üstünde aynı geri butonu vardır. Geri, önceki ekrana filtre, sayfa ve kaydırma konumuyla döner; kaydedilmiş bir formun boş haline dönülmez; bağlantıyla doğrudan açılan ekranda bir üst ekrana gider.
- **N-02** (04.12) **Kaydedilmemiş değişiklik:** sipariş, hızlı sipariş, ürün ve müşteri formunda kaydedilmemiş değişiklik varken geri veya menüden başka ekrana geçiş onay ister.
- **B-25** (04.12) **Sesli komut izni:** mikrofon izni yalnızca bayi mikrofona dokunduğunda istenir, izin verildiyse bir daha sorulmaz. İzin kapalıysa kullandığı tarayıcıda ayarın nereden açılacağı yazılır; tarayıcı sesli komutu desteklemiyorsa bu, izin hatası olarak değil uyumluluk mesajı olarak gösterilir. Sesli komut çalışmasa da sipariş dokunarak girilebilir.
- **B-26** (08.12) **Sesli komut sorun bildirimi:** sesli komut çalışmazsa ekranda nedeni ve ne yapılacağı bir kodla (MIK-1…MIK-4) yazar; aynı bilgi teşhis için işlem geçmişine kaydedilir. Ana ekrandaki uygulama yeni sürüm yayınlandığında, kaydedilmemiş iş yoksa kendini yeniler.
- **R-08** (04.12, 05.12'de PF-01 ile güncellendi) **Bayi performansı:** yönetici (ve yetki verilen personel) bayilerin damacana, PET su ve soda miktarlarını son 7 gün / 4 hafta / 6 ay için görür. "Bayinin bizden alımı" tamamlanmış satışlardan (iptal hariç, iade düşülmüş), "bayinin müşteriye teslimatı" teslim edilmiş bayi siparişlerinden sayılır. Ürün grubu kategoriden gelir; boş kap, depozito, tüp, pompa, sebil parçası ve bardak sayılmaz. Farklı birimler toplanmaz. Bayiler bu ekranı görmez. Tutar gösterilmez.
- **O-34** (30.11) **Teslim edilmiş sipariş düzeltme:** yönetici ve kişisel yetki verilen personel (Hüseyin) teslim edilmiş veya bayi adına kapatılmış siparişin ürün, miktar, fiyat, müşteri, adres ve notunu düzeltebilir. Faturası kesilmişse önce fatura iptal edilmelidir. Teslimde alınan nakit/POS aynen kalır; yalnızca tutar farkı cariye yansır; stok ve kap bakiyesi düzeltilir. Teslim zamanı değişmez. Her düzeltme eski/yeni değerle işlem geçmişine yazılır.
- **O-35** (30.11) **Fiyatsız ürün siparişte:** personelin sipariş ekranında stoktaki tüm aktif ürünler görünür; fiyatı tanımlı olmayan ürün "Fiyat girilecek" kartıyla listelenir, eklenince birim fiyat kutusu açılır ve fiyat yazılmadan sipariş kaydedilmez. Elle girilen fiyat işlem geçmişine özel fiyat olarak yazılır. Bayi ve ev müşterisi ekranında fiyatsız ürün görünmez.
- **B-20** (30.11) **Bayinin tüm müşterilere erişimi:** kişisel 'bayi_tum_musteri' yetkisi olan bayi (yalnızca Sağlam Ticaret/İbrahim) tüm aktif ev ve kurumsal müşterileri ad, telefon ve adresle arar; ad, telefon, adres ve fiyatları görür, onlara sipariş girer ve kendi siparişlerini günceller. Diğer bayiler yalnızca kendi müşterilerini görür. Yönetim/sistem ayarlarına erişim verilmez.
- **B-21** (30.11) **Bayi adına sipariş:** yönetici/personel "Bayi Siparişi Gir" ile müşteri ve bayiyi seçerek sipariş girer; kaynak 'bayi_adina' olarak saklanır. Bayinin kendi girdiği sipariş 'bayi' kaynağıyla saklanır; kaynak sonradan değişmez. İkisi de teslim eden bayiye bağlıdır, sipariş listesinde rozetle ayrılır.
- **B-22** (30.11) **Hızlı Sipariş Gir (bayi):** müşteri → adres → ürün (damacana, bardak su, sade soda; marka/ambalaj/fiyat ürün verisinden) → özet → oluştur. Fiyatı tanımsız ürün eklenemez. Teslimat bayinin kendisindedir (bayi teslim edip kapatır; merkez stoğu/carisi değişmez, mevcut bayi teslim kuralı).
- **B-23** (30.11) **Mükerrer koruma:** aynı gönderim (aynı kimlik) ikinci kez kayıt açmaz, "daha önce kaydedildi" denir; aynı müşteriye 15 dakika içinde aynı kalemlerle açık sipariş varsa açık onay istenir. Sipariş kaydı ve bayinin teslim kapatması kullanıcı/bayi/kaynak/kalemlerle işlem geçmişine yazılır.
- **B-24** (30.11) **Sesli komut:** isteğe bağlı, yalnızca ekran açıkken ve mikrofona dokununca dinler. Belirsiz müşteri (birden fazla eşleşme), söylenmeyen adet, belirsiz marka ya da düşük tanıma güveninde tahmin edilmez, tekrar sorulur. Kayıttan önce özet okunur ve "evet" beklenir; teslim kapatmada sipariş tek ve belirliyse önce sorulur.
- **F-43** (30.11) **Marka ve kategori:** ürün ekleme ekranından seçilir veya aynı ekranda yeni eklenir. Yönetici ve ürün düzenleme yetkilisi ekleyebilir; aynı ad (büyük/küçük harf ve boşluk farkı gözetilmez) ikinci kez açılmaz, mevcut olan seçilir. Mevcut markayı/kategoriyi yeniden adlandırma yöneticidedir.

## 29. Giderler ve gelir-gider raporu (22.10.2026)

- **K-11** **Giderler** sekmesi: yönetici ve personel (sevkiyat, satış, depo — şu an Hüseyin ve Selin) gider girer: kalem, tutar (KDV dahil, ödenen), tarih, ödeme şekli (banka/kart veya dükkân kasasından nakit; nakit olan günün kasasından düşer), açıklama. **Personel maaşları, Kira ve Vergi/SGK** yalnızca yöneticinin girebildiği kısıtlı kalemlerdir; personel bu kalemleri görmez. Elektrik/su, yakıt, araç, sarf, temizlik, yemek ve diğer giderleri herkes girer. Yönetici yeni kalem ekleyebilir ve kısıtlı işaretleyebilir.
- **K-12** Personel yalnızca **kendi girdiği** son 60 günün giderlerini görür; toplam gider, diğer personelin girişleri, gelir ve kâr ona görünmez. Personel ileri tarihli veya 1 aydan eski tarihli gider giremez (yönetici girebilir).
- **K-13** Gider silinmez, gerekçeyle iptal edilir: yönetici her zaman, personel kendi girdiğini aynı gün. Kasadan ödenmiş gider iptal edilince tutar kasaya geri yazılır.
- **K-14** Mal kabulde onaylanan alış faturaları (alış fiyatı × miktar) **otomatik olarak "Mal alımı" gideri** sayılır; Giderler'e ayrıca girilmez.
- **K-15** **Her ay düzenli gider** (yalnızca yönetici): Gider ekle'de "Her ay düzenli" kutucuğu işaretlenir; kalem, aylık tutar, kime (ör. Selin), ilk ay ve ayın kaçında ödendiği girilir. Ayın 31'i gibi kısa ayda olmayan günler ayın son gününe yazılır. Düzenli giderler banka/havale ödemesi sayılır, kasayı etkilemez.
- **K-16** Zamanı gelen düzenli gider kendiliğinden gider kaydına dönüşür ve gelir-gider grafiğine yansır (Giderler veya Gelir-gider açıldığında işlenir; ayın günü gelmeden o ayın kaydı oluşmaz). Her düzenli gider için her ay en fazla bir kayıt oluşur; o ayın kaydı iptal edilirse yeniden oluşmaz. Listede "Düzenli" etiketiyle görünür.
- **K-17** Düzenli giderin tutarı/günü değiştirilirse yalnızca sonraki aylara yansır; oluşmuş kayıtlar değişmez. "Durdur" ile durdurulur; yeniden başlatılınca durduğu aylar geriye dönük oluşmaz, o aydan devam eder.
- **GG-01** **Gelir-gider raporu** (Raporlar → Gelir-gider; yalnızca yönetici): seçilen ay için gelir, gider, brüt kâr, net kâr; son 12 ayın aylık grafiği ve seçilen ayın **haftalık** (pazartesi başlangıçlı, ay içinde kırpılmış) grafiği; Excel'e aktarılır.
- **GG-02** Hesap: **Gelir** = tamamlanan satış ve teslimatların ürün tutarı (depozito hariç) − iadeler (iade tarihinde). **Gider** = mal alımı (onaylı mal kabul, belge tarihinde) + işletme giderleri (gider tarihinde). **Brüt kâr** = gelir − mal alımı; **Net kâr** = brüt kâr − işletme giderleri. Tüm tutarlar KDV dahildir. Bilgi olarak satılan malın maliyetine göre brüt kâr da gösterilir (stok yapılan aylarda fark büyük olur).
- **GG-03** Grafik renkleri: faturası **kesilmiş** satış **yeşil**, faturası **kesilmemiş** satış/teslimat **turuncu** (fatura kesilince yeşile döner), giderler **kırmızı** çubuk; çubuk altında net kâr (zarar kırmızı). İadeler önce turuncudan düşülür.
- **GG-04** **Geçmiş dönem (Logo İşbaşı faturaları)**: İşbaşı'ndan alınan satış ve alış fatura listeleri ALKASU'ya referans olarak işlenir. Satış faturaları faturalı gelir (yeşil), alış faturaları mal alımı sayılır; iade faturaları eksi, iptal faturalar hariç. Tutarlar KDV dahil (Logo "Toplam (TL)").
- **GG-05** Çifte sayımı önlemek için geçmiş faturalar yalnızca belirlenen **son güne kadar** rapora girer (varsayılan 30.09.2026; ALKASU Ekim 2026'dan itibaren kendi satış ve mal kabul kayıtlarını tutar). Son gün yönetici kararıyla değiştirilir.
- **GG-06** Raporda aylık **brüt marj** (brüt kâr / gelir) ve **net marj** gösterilir. Geçmiş dönemde faturasız satışlar görünmez; alış kaydı olmayan aylar "alış kaydı yok" olarak işaretlenir (marj olduğundan yüksek görünür). Fatura dosyaları kişisel/ticari veri içerdiğinden kod deposuna konmaz.
