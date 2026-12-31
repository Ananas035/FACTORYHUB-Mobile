import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import {
  IMAGE_PICK_BAD_TYPE,
  IMAGE_PICK_EXCEEDED,
  IMAGE_PICK_FAILED,
  PRODUCT_IMAGE_MAX_BYTES,
  pickImage,
} from '../../../src/core/deviceIo';
import { inventoryPath, productPath, useNav } from '../../../src/core/nav';
import { errorKey, errorParams } from '../../../src/domain/errors';
import type { ImageInput } from '../../../src/domain/images';
import { minorToInput, parseAmountToMinor } from '../../../src/domain/money';
import type { ProductInventorySummary } from '../../../src/domain/types';
import { AttachmentImage } from '../../../src/ui/ProductImage';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Divider,
  ErrorState,
  LoadingState,
  Screen,
  TextField,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

const MAX_COLORS = 30;

export default function ProductRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  const isNew = !rawId || rawId === 'new';
  const id = isNew ? null : Number(rawId);
  if (!isNew && (!Number.isInteger(id) || (id as number) <= 0)) {
    return <ProductEditor productId={null} invalidId />;
  }
  return <ProductEditor productId={id} key={rawId ?? 'new'} />;
}

function ProductEditor({ productId, invalidId = false }: { productId: number | null; invalidId?: boolean }) {
  const { services, t, isRTL, showMessage, showError } = useApp();
  const nav = useNav();
  const isEdit = productId !== null;

  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [product, setProduct] = useState<ProductInventorySummary | null>(null);

  const [modelName, setModelName] = useState('');
  const [modelCode, setModelCode] = useState('');
  const [price, setPrice] = useState('');
  const [stockPieces, setStockPieces] = useState('0');
  const [colorCount, setColorCount] = useState('0');
  const [colorNames, setColorNames] = useState<string[]>([]);

  const [existingImageId, setExistingImageId] = useState<number | null>(null);
  const [picked, setPicked] = useState<{ image: ImageInput; previewUri: string } | null>(null);
  const [removeImage, setRemoveImage] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteMessage, setConfirmDeleteMessage] = useState('');
  const [deleting, setDeleting] = useState(false);

  const loadProduct = useCallback(async () => {
    if (productId === null) return;
    setLoading(true);
    setLoadError(null);
    try {
      const found = await services.products.get(productId);
      setProduct(found);
      setModelName(found.modelName);
      setModelCode(String(found.modelCode));
      setPrice(minorToInput(found.priceMinor));
      setStockPieces(String(found.stockPieces));
      setColorCount(String(found.colors.length));
      setColorNames([...found.colors]);
      setExistingImageId(found.imageAttachmentId);
      setPicked(null);
      setRemoveImage(false);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [productId, services]);

  useEffect(() => {
    void loadProduct();
  }, [loadProduct]);

  const changeColorCount = (value: string) => {
    const digits = value.replace(/[^0-9]/g, '').slice(0, 2);
    setColorCount(digits);
    const count = digits === '' ? 0 : Number(digits);
    const safeCount = Math.min(MAX_COLORS, Math.max(0, Number.isFinite(count) ? count : 0));
    setColorNames((previous) => {
      const next = previous.slice(0, safeCount);
      while (next.length < safeCount) next.push('');
      return next;
    });
  };

  const colorPlaceholder = useMemo(() => t('prd_color_placeholder'), [t]);

  const handlePickImage = async () => {
    setError(null);
    const result = await pickImage(PRODUCT_IMAGE_MAX_BYTES);
    if (result.status === 'cancelled') return;
    if (result.status === 'error') {
      if (result.reason === IMAGE_PICK_EXCEEDED) {
        setError(t('err_product_image_too_large', { maxMb: 5 }));
      } else if (result.reason === IMAGE_PICK_BAD_TYPE) {
        setError(t('err_image_type'));
      } else {
        setError(t('prd_error_image_read'));
      }
      return;
    }
    setPicked({ image: result.image, previewUri: result.previewUri });
    setRemoveImage(false);
  };

  const handleSave = async () => {
    setError(null);
    if (!modelName.trim()) {
      setError(t('err_product_name_required'));
      return;
    }
    if (!/^\d+$/.test(modelCode.trim())) {
      setError(t('prd_error_code_integer'));
      return;
    }
    const codeNumber = Number(modelCode.trim());
    if (!Number.isSafeInteger(codeNumber) || codeNumber <= 0 || codeNumber > 2_147_483_647) {
      setError(t('err_product_code_invalid'));
      return;
    }
    let priceMinor: number;
    try {
      priceMinor = parseAmountToMinor(price);
    } catch (err) {
      setError(t(errorKey(err), errorParams(err)));
      return;
    }
    if (!/^\d+$/.test(stockPieces.trim())) {
      setError(t('err_product_stock_invalid'));
      return;
    }
    const stockNumber = Number(stockPieces.trim());
    if (!Number.isSafeInteger(stockNumber) || stockNumber < 0) {
      setError(t('err_product_stock_invalid'));
      return;
    }
    if (!/^\d+$/.test(colorCount.trim())) {
      setError(t('prd_colors_count_invalid'));
      return;
    }
    const countNumber = Number(colorCount.trim());
    if (countNumber < 0 || countNumber > MAX_COLORS) {
      setError(t(countNumber > MAX_COLORS ? 'err_too_many_colors' : 'prd_colors_count_invalid'));
      return;
    }

    const colors = colorNames.slice(0, countNumber).map((name) => name.trim());
    const input = {
      modelName: modelName.trim(),
      modelCode: codeNumber,
      priceMinor,
      stockPieces: stockNumber,
      colors,
      image: picked?.image ?? null,
      removeImage: !picked && removeImage,
    };

    setSaving(true);
    try {
      if (isEdit && productId !== null) {
        const updated = await services.products.update(productId, input);
        setProduct(updated);
        setExistingImageId(updated.imageAttachmentId);
        setPicked(null);
        setRemoveImage(false);
        showMessage(t('prd_saved'), 'success');
      } else {
        await services.products.create(input);
        showMessage(t('prd_saved'), 'success');
        nav.back();
      }
    } catch (err) {
      setError(t(errorKey(err), errorParams(err)));
    } finally {
      setSaving(false);
    }
  };

  const openDelete = async () => {
    if (productId === null) return;
    try {
      const referenced = await services.products.isReferenced(productId);
      setConfirmDeleteMessage(referenced ? t('mob_confirm_archive_msg') : t('prd_confirm_delete_text'));
      setConfirmDelete(true);
    } catch (err) {
      showError(err);
    }
  };

  const handleDelete = async () => {
    if (productId === null) return;
    setDeleting(true);
    try {
      const result = await services.products.deleteOrArchive(productId);
      setConfirmDelete(false);
      showMessage(result === 'archived' ? t('prd_archived_ok') : t('prd_deleted_ok'), 'success');
      if (result === 'deleted') {
        nav.replace('/(app)/products');
      } else {
        await loadProduct();
      }
    } catch (err) {
      setConfirmDelete(false);
      showError(err);
    } finally {
      setDeleting(false);
    }
  };

  if (invalidId) {
    return (
      <Screen title={t('prd_edit_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t('err_product_not_found')} onRetry={() => nav.replace('/(app)/products')} />
      </Screen>
    );
  }

  if (isEdit && loading && !product) {
    return (
      <Screen title={t('prd_edit_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState />
      </Screen>
    );
  }

  if (isEdit && loadError && !product) {
    return (
      <Screen title={t('prd_edit_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t(errorKey(loadError), errorParams(loadError))} onRetry={() => void loadProduct()} />
      </Screen>
    );
  }

  const title = isEdit ? t('prd_edit_title') : t('prd_add_title');
  const showExistingImage = Boolean(picked) || (existingImageId !== null && !removeImage);

  return (
    <Screen title={title} showBack onBack={() => nav.back()}>
      {product?.isArchived ? <Banner tone="warning" text={t('prd_archived_note')} /> : null}

      <Card>
        <Txt weight="bold" size={15}>
          {t('prd_model_image')}
        </Txt>
        <View style={[styles.imageRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.imageBox}>
            {picked ? (
              <Image source={{ uri: picked.previewUri }} style={styles.image} resizeMode="cover" />
            ) : existingImageId !== null && !removeImage ? (
              <AttachmentImage attachmentId={existingImageId} size={104} radius={16} />
            ) : (
              <View style={styles.imagePlaceholder}>
                <Txt size={26}>👕</Txt>
                <Txt size={11} color={palette.muted} align="center" style={{ marginTop: 4 }}>
                  {t('prd_no_image')}
                </Txt>
              </View>
            )}
          </View>
          <View style={styles.flex}>
            <Button
              label={picked ? t('prd_change_image') : t('prd_choose_image')}
              onPress={handlePickImage}
              variant="outline"
              size="sm"
              icon="🖼"
            />
            {showExistingImage ? (
              <Button
                label={t('prd_remove_image')}
                onPress={() => {
                  setPicked(null);
                  setRemoveImage(true);
                }}
                variant="ghost"
                size="sm"
                style={{ marginTop: 6 }}
              />
            ) : null}
            <Txt size={11} color={palette.muted} style={{ marginTop: 6, lineHeight: 17 }}>
              {t('fac_logo_hint')}
            </Txt>
            {picked ? (
              <Txt size={11} color={palette.primary} weight="semibold" style={{ marginTop: 4 }}>
                {t('prd_new_image_note')}
              </Txt>
            ) : removeImage && existingImageId !== null ? (
              <Txt size={11} color={palette.warning} weight="semibold" style={{ marginTop: 4 }}>
                {t('prd_image_removed_note')}
              </Txt>
            ) : null}
          </View>
        </View>
      </Card>

      <Card>
        <Txt weight="bold" size={15} style={{ marginBottom: 10 }}>
          {t('fac_details')}
        </Txt>
        <View style={styles.form}>
          <TextField
            label={t('prd_name_label')}
            value={modelName}
            onChangeText={setModelName}
            placeholder={t('prd_name_placeholder')}
            required
            editable={!saving}
            maxLength={150}
          />
          <View style={[styles.row, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <TextField
              label={t('prd_code_label')}
              value={modelCode}
              onChangeText={(value) => setModelCode(value.replace(/[^0-9]/g, '').slice(0, 10))}
              placeholder={t('prd_code_placeholder')}
              keyboardType="number-pad"
              required
              editable={!saving}
              containerStyle={styles.flex}
            />
            <TextField
              label={t('prd_price_label')}
              value={price}
              onChangeText={setPrice}
              placeholder={t('prd_price_placeholder')}
              keyboardType="decimal-pad"
              required
              editable={!saving}
              containerStyle={styles.flex}
            />
          </View>
          <TextField
            label={t('prd_pieces_label')}
            value={stockPieces}
            onChangeText={(value) => setStockPieces(value.replace(/[^0-9]/g, '').slice(0, 9))}
            placeholder={t('prd_pieces_placeholder')}
            keyboardType="number-pad"
            selectTextOnFocus
            required
            editable={!saving && !product?.isArchived}
            hint={isEdit ? t('prd_stock_adjust_hint') : t('prd_initial_stock_hint')}
          />
          <Divider />
          <TextField
            label={t('prd_num_colors_label')}
            value={colorCount}
            onChangeText={changeColorCount}
            placeholder={t('prd_num_colors_placeholder')}
            keyboardType="number-pad"
            selectTextOnFocus
            editable={!saving}
          />
          {colorNames.length > 0 ? (
            <View style={styles.colorsBox}>
              <Txt size={12.5} weight="semibold" color={palette.body}>
                {t('prd_colors_hint')}
              </Txt>
              {colorNames.map((name, index) => (
                <TextField
                  key={index}
                  label={`${colorPlaceholder} ${index + 1}`}
                  value={name}
                  onChangeText={(value) =>
                    setColorNames((prev) => prev.map((item, i) => (i === index ? value : item)))
                  }
                  editable={!saving}
                  maxLength={50}
                />
              ))}
            </View>
          ) : null}
          {error ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {error}
            </Txt>
          ) : null}
        </View>
      </Card>

      <Button
        label={saving ? t('mob_saving') : isEdit ? t('prd_save_changes') : t('prd_add_model')}
        onPress={handleSave}
        loading={saving}
        disabled={product?.isArchived ?? false}
        fullWidth
        size="lg"
      />

      {product?.isArchived ? (
        <Txt size={12} color={palette.muted} align="center">
          {t('prd_archived_note')}
        </Txt>
      ) : null}

      {isEdit && productId !== null && product ? (
        <Card>
          <Button
            label={t('prd_stock_history_link')}
            onPress={() => nav.push(inventoryPath(productId))}
            variant="outline"
            icon="📦"
            fullWidth
          />
          {product.isArchived ? (
            <Badge label={t('mob_archived')} tone="warning" />
          ) : (
            <Button
              label={t('prd_delete')}
              onPress={() => void openDelete()}
              variant="ghost"
              icon="🗑"
              fullWidth
              style={{ marginTop: 8 }}
            />
          )}
        </Card>
      ) : null}

      <ConfirmDialog
        visible={confirmDelete}
        title={t('prd_delete_title')}
        message={confirmDeleteMessage}
        confirmLabel={t('prd_delete')}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
        loading={deleting}
        danger
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  form: { gap: 12 },
  row: { gap: 10, alignItems: 'flex-start' },
  imageRow: { alignItems: 'center', gap: 14, marginTop: 10 },
  imageBox: {
    width: 104,
    height: 104,
    borderRadius: 16,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: palette.border,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: { width: '100%', height: '100%' },
  imagePlaceholder: { alignItems: 'center', justifyContent: 'center' },
  colorsBox: {
    gap: 10,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: palette.border,
  },
});
