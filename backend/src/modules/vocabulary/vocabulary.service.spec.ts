import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { VocabularyService } from './vocabulary.service.js';

describe('VocabularyService', () => {
  let service: VocabularyService;
  let mockVocabItemModel: any;
  let mockMeaningModel: any;
  let mockOccurrenceModel: any;

  const mockUserId = '507f1f77bcf86cd799439011';
  const mockItemId = '507f1f77bcf86cd799439012';
  const mockMeaningId = '507f1f77bcf86cd799439013';
  const mockOccId = '507f1f77bcf86cd799439014';

  beforeEach(() => {
    vi.clearAllMocks();

    mockVocabItemModel = {
      findOne: vi.fn(),
      create: vi.fn(),
      countDocuments: vi.fn(),
      find: vi.fn(),
      findOneAndUpdate: vi.fn(),
    };

    mockMeaningModel = {
      findOne: vi.fn(),
      create: vi.fn(),
      countDocuments: vi.fn(),
      updateOne: vi.fn(),
      updateMany: vi.fn(),
    };

    mockOccurrenceModel = {
      create: vi.fn(),
      countDocuments: vi.fn(),
      find: vi.fn(),
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      updateMany: vi.fn(),
    };

    const mockAiService = {
      lookupInContext: vi.fn().mockResolvedValue({
        lemma: 'scale',
        meaning: 'to expand proportionally',
        example: 'We need to scale.',
        cached: false,
      }),
    };

    service = new VocabularyService(
      mockVocabItemModel as any,
      mockMeaningModel as any,
      mockOccurrenceModel as any,
      mockAiService as any,
    );
  });

  describe('lookup', () => {
    it('should delegate lookup to AiService', async () => {
      const res = await service.lookup({
        selectedText: 'scale',
        contextText: 'We need to scale.',
      });
      expect(res.lemma).toBe('scale');
      expect(res.meaning).toBe('to expand proportionally');
    });
  });

  describe('saveOccurrence', () => {
    it('should create new VocabularyItem, Meaning, and Occurrence when they do not exist', async () => {
      mockVocabItemModel.findOne.mockResolvedValue(null);
      mockVocabItemModel.create.mockResolvedValue({
        _id: mockItemId,
        lemma: 'ephemeral',
        partOfSpeech: 'adjective',
      });

      mockMeaningModel.findOne.mockResolvedValue(null);
      mockMeaningModel.create.mockResolvedValue({
        _id: mockMeaningId,
        definition: 'lasting for a very short time',
      });

      mockOccurrenceModel.create.mockResolvedValue({
        _id: mockOccId,
      });

      const result = await service.saveOccurrence(
        {
          lemma: 'Ephemeral',
          meaning: 'lasting for a very short time',
          sentence: 'Fame in the digital age is ephemeral.',
          sourceUrl: 'https://example.com/fame',
          partOfSpeech: 'adjective',
        },
        mockUserId,
      );

      expect(mockVocabItemModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          lemma: 'ephemeral',
          partOfSpeech: 'adjective',
        }),
      );
      expect(mockMeaningModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          definition: 'lasting for a very short time',
        }),
      );
      expect(mockOccurrenceModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          sentence: 'Fame in the digital age is ephemeral.',
          sourceUrl: 'https://example.com/fame',
        }),
      );
      expect(result).toEqual({
        occurrenceId: mockOccId,
        vocabularyItemId: mockItemId,
        meaningId: mockMeaningId,
      });
    });

    it('should save tags when provided with new Meaning', async () => {
      mockVocabItemModel.findOne.mockResolvedValue(null);
      mockVocabItemModel.create.mockResolvedValue({
        _id: mockItemId,
        lemma: 'walk along',
      });

      mockMeaningModel.findOne.mockResolvedValue(null);
      mockMeaningModel.create.mockResolvedValue({
        _id: mockMeaningId,
        definition: 'move parallel to boundary',
        tags: ['#preposition-of-movement'],
      });

      mockOccurrenceModel.create.mockResolvedValue({
        _id: mockOccId,
      });

      await service.saveOccurrence(
        {
          lemma: 'walk along',
          meaning: 'move parallel to boundary',
          sentence: 'We walk along the river.',
          sourceUrl: 'https://example.com',
          tags: ['#preposition-of-movement'],
        },
        mockUserId,
      );

      expect(mockMeaningModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          tags: ['#preposition-of-movement'],
        }),
      );
    });

    it('should reuse existing VocabularyItem and Meaning if they already exist', async () => {
      const existingItem = {
        _id: mockItemId,
        lemma: 'ephemeral',
        isDeleted: false,
        save: vi.fn(),
      };
      const existingMeaning = {
        _id: mockMeaningId,
        definition: 'lasting for a very short time',
        isDeleted: false,
        save: vi.fn(),
      };

      mockVocabItemModel.findOne.mockResolvedValue(existingItem);
      mockMeaningModel.findOne.mockResolvedValue(existingMeaning);
      mockOccurrenceModel.create.mockResolvedValue({
        _id: mockOccId,
      });

      const result = await service.saveOccurrence(
        {
          lemma: 'ephemeral',
          meaning: 'lasting for a very short time',
          sentence: 'Spring blossoms are beautiful but ephemeral.',
          sourceUrl: 'https://example.com/spring',
        },
        mockUserId,
      );

      expect(mockVocabItemModel.create).not.toHaveBeenCalled();
      expect(mockMeaningModel.create).not.toHaveBeenCalled();
      expect(mockOccurrenceModel.create).toHaveBeenCalled();
      expect(result.occurrenceId).toBe(mockOccId);
    });
  });

  describe('findAll', () => {
    it('should return paginated items with meaning and occurrence counts', async () => {
      mockVocabItemModel.countDocuments.mockResolvedValue(1);
      mockVocabItemModel.find.mockReturnValue({
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([
          {
            _id: mockItemId,
            lemma: 'ephemeral',
            partOfSpeech: 'adjective',
            createdAt: new Date(),
          },
        ]),
      });

      mockMeaningModel.countDocuments.mockResolvedValue(2);
      mockOccurrenceModel.countDocuments.mockResolvedValue(3);

      const result = await service.findAll(mockUserId, { page: 1, limit: 10 });

      expect(result.total).toBe(1);
      expect(result.items[0]).toEqual(
        expect.objectContaining({
          id: mockItemId,
          lemma: 'ephemeral',
          meaningsCount: 2,
          occurrencesCount: 3,
        }),
      );
    });

    it('should escape regex special characters in search query', async () => {
      mockVocabItemModel.countDocuments.mockResolvedValue(0);
      mockVocabItemModel.find.mockReturnValue({
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
      });

      await service.findAll(mockUserId, { page: 1, limit: 10, search: 'c++ (test).*[a]' });

      expect(mockVocabItemModel.countDocuments).toHaveBeenCalledWith(
        expect.objectContaining({
          lemma: {
            $regex: 'c\\+\\+ \\(test\\)\\.\\*\\[a\\]',
            $options: 'i',
          },
        }),
      );
    });
  });

  describe('findOccurrences', () => {
    it('should return occurrences for valid vocabulary item', async () => {
      mockVocabItemModel.findOne.mockResolvedValue({ _id: mockItemId });
      mockOccurrenceModel.find.mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        sort: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([
          {
            _id: mockOccId,
            sentence: 'Sample sentence',
            selectedText: 'sample',
            sourceUrl: 'https://example.com',
            sourceTitle: 'Example',
            meaningId: { definition: 'Sample def', example: 'Sample ex', tags: ['#preposition-of-movement'] },
            capturedAt: new Date(),
          },
        ]),
      });

      const result = await service.findOccurrences(mockUserId, mockItemId);
      expect(result.occurrences).toHaveLength(1);
      expect(result.occurrences[0].sentence).toBe('Sample sentence');
      expect(result.occurrences[0].meaning).toBe('Sample def');
      expect(result.occurrences[0].tags).toEqual(['#preposition-of-movement']);
    });

    it('should throw NotFoundException if vocabulary item does not exist', async () => {
      mockVocabItemModel.findOne.mockResolvedValue(null);

      await expect(
        service.findOccurrences(mockUserId, mockItemId),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteOccurrence', () => {
    it('should soft delete occurrence', async () => {
      mockOccurrenceModel.findOneAndUpdate.mockResolvedValue({
        _id: mockOccId,
        isDeleted: true,
      });

      const result = await service.deleteOccurrence(mockUserId, mockOccId);
      expect(result).toEqual({ success: true });
    });

    it('should throw NotFoundException when occurrence not found', async () => {
      mockOccurrenceModel.findOneAndUpdate.mockResolvedValue(null);

      await expect(
        service.deleteOccurrence(mockUserId, mockOccId),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteVocabularyItem', () => {
    it('should cascade soft delete item, meanings, and occurrences', async () => {
      mockVocabItemModel.findOneAndUpdate.mockResolvedValue({
        _id: mockItemId,
        isDeleted: true,
      });
      mockMeaningModel.updateMany.mockResolvedValue({ modifiedCount: 2 });
      mockOccurrenceModel.updateMany.mockResolvedValue({ modifiedCount: 4 });

      const result = await service.deleteVocabularyItem(mockUserId, mockItemId);

      expect(mockVocabItemModel.findOneAndUpdate).toHaveBeenCalled();
      expect(mockMeaningModel.updateMany).toHaveBeenCalled();
      expect(mockOccurrenceModel.updateMany).toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });

    it('should throw NotFoundException when vocabulary item not found', async () => {
      mockVocabItemModel.findOneAndUpdate.mockResolvedValue(null);

      await expect(
        service.deleteVocabularyItem(mockUserId, mockItemId),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('ObjectId validation', () => {
    it('should throw NotFoundException for malformed itemId or userId without querying DB', async () => {
      await expect(service.findOccurrences(mockUserId, 'bad-id')).rejects.toThrow(NotFoundException);
      await expect(service.findOccurrences('bad-user', mockItemId)).rejects.toThrow(NotFoundException);
      await expect(
        service.updateOccurrence(mockUserId, 'bad-occ-id', { sentence: 'updated' }),
      ).rejects.toThrow(NotFoundException);
      await expect(service.deleteOccurrence(mockUserId, 'bad-occ-id')).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.deleteVocabularyItem(mockUserId, 'bad-item-id')).rejects.toThrow(
        NotFoundException,
      );

      expect(mockVocabItemModel.findOne).not.toHaveBeenCalled();
      expect(mockOccurrenceModel.findOne).not.toHaveBeenCalled();
      expect(mockOccurrenceModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(mockVocabItemModel.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });
});
